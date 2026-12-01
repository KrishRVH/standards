const processBoundaryModules = new Set(['cluster', 'node:cluster', 'node:worker_threads', 'worker_threads']);
const timerModules = new Set(['node:timers', 'node:timers/promises', 'timers', 'timers/promises']);
const objectMutationMethods = new Set([
  'assign',
  'defineProperties',
  'defineProperty',
  'freeze',
  'preventExtensions',
  'seal',
  'setPrototypeOf',
]);
const reflectMutationMethods = new Set([
  'defineProperty',
  'deleteProperty',
  'preventExtensions',
  'set',
  'setPrototypeOf',
]);
const timerMethods = new Set(['setImmediate', 'setInterval', 'setTimeout']);
const processModules = new Set(['node:process', 'process']);
const hostModule = /^(?:node:|bun(?::|$))/u;
// Without a host, the owner is the ambient global object itself.
const ambientRuntimeMembers = [
  { messageId: 'timer', members: timerMethods },
  { messageId: 'microtask', members: new Set(['queueMicrotask']) },
  { messageId: 'sleep', host: 'Bun', modules: new Set(['bun']), members: new Set(['sleep', 'sleepSync']) },
  { messageId: 'exit', host: 'process', modules: processModules, members: new Set(['abort', 'exit']) },
  { messageId: 'workingDirectory', host: 'process', modules: processModules, members: new Set(['chdir']) },
];
const collectionConstructors = new Set(['Array', 'Map', 'Set', 'WeakMap', 'WeakSet']);
const collectionMutationMethods = new Set([
  'add',
  'clear',
  'copyWithin',
  'delete',
  'fill',
  'pop',
  'push',
  'reverse',
  'set',
  'shift',
  'sort',
  'splice',
  'unshift',
]);
const effectBodyBuilders = new Set(['fn', 'fnUntraced', 'gen']);
const syncSchemaCodecs = new Set(['decodeSync', 'decodeUnknownSync', 'encodeSync', 'encodeUnknownSync']);
const testRegistrars = new Set(['describe', 'it', 'test']);
// bun:test exports each registrar's skipping alias under an x prefix.
const skippedTestRegistrars = new Set([...testRegistrars].map((registrar) => `x${registrar}`));
const disablingTestModifiers = new Set(['failing', 'failingIf', 'if', 'skip', 'skipIf', 'todo', 'todoIf']);
const functionTypes = new Set(['ArrowFunctionExpression', 'FunctionDeclaration', 'FunctionExpression']);
const thisBinders = new Set([
  'AccessorProperty',
  'FunctionDeclaration',
  'FunctionExpression',
  'PropertyDefinition',
  'StaticBlock',
]);

function exportedName(node) {
  return node.type === 'Identifier' ? node.name : String(node.value);
}

function unwrapExpression(node) {
  let current = node;
  while (
    current?.type === 'ChainExpression' ||
    current?.type === 'TSAsExpression' ||
    current?.type === 'TSNonNullExpression' ||
    current?.type === 'TSSatisfiesExpression' ||
    current?.type === 'TSTypeAssertion'
  ) {
    current = current.expression;
  }

  return current;
}

function variableFor(identifier, sourceCode) {
  let scope = sourceCode.getScope(identifier);
  while (scope !== null) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) {
      return variable;
    }
    scope = scope.upper;
  }

  return undefined;
}

function isUnboundIdentifier(node, name, sourceCode) {
  if (node.type !== 'Identifier' || node.name !== name) {
    return false;
  }

  const variable = variableFor(node, sourceCode);
  return variable === undefined || variable.defs.length === 0;
}

function immutableBinding(identifier, sourceCode) {
  const variable = variableFor(identifier, sourceCode);
  // A same-named type shares the variable without rebinding its value.
  const definitions = variable?.defs.filter(({ type }) => type !== 'Type') ?? [];
  const [definition] = definitions;
  if (definitions.length !== 1 || definition.type !== 'Variable' || definition.node.parent?.kind !== 'const') {
    return undefined;
  }

  return { definition, variable };
}

/** Whether an import or export specifier, given its own and its declaration's kind, names a runtime value. */
function isValueSpecifier(kinds) {
  return !kinds.includes('type');
}

function importedBinding(identifier, sourceCode) {
  const [definition] = variableFor(identifier, sourceCode)?.defs ?? [];
  if (definition?.type !== 'ImportBinding') {
    return undefined;
  }

  const specifier = definition.node;
  // An `import x = ...` binding names no module source.
  if (specifier.type === 'TSImportEqualsDeclaration') {
    return undefined;
  }

  return {
    module: specifier.parent.source.value,
    name:
      specifier.type === 'ImportSpecifier'
        ? exportedName(specifier.imported)
        : specifier.type === 'ImportDefaultSpecifier'
          ? 'default'
          : '*',
  };
}

function directInitializer(identifier, sourceCode, seenVariables) {
  const binding = immutableBinding(identifier, sourceCode);
  if (
    binding === undefined ||
    binding.definition.node.id.type !== 'Identifier' ||
    seenVariables.has(binding.variable)
  ) {
    return undefined;
  }

  seenVariables.add(binding.variable);
  return binding.definition.node.init ?? undefined;
}

function staticString(node, sourceCode, seenVariables = new Set()) {
  const expression = unwrapExpression(node);
  if (expression?.type === 'Literal' && typeof expression.value === 'string') {
    return expression.value;
  }

  if (expression?.type === 'TemplateLiteral') {
    let value = '';
    for (const [index, quasi] of expression.quasis.entries()) {
      value += quasi.value.cooked ?? quasi.value.raw;
      const substitution = expression.expressions[index];
      if (substitution !== undefined) {
        const resolved = staticString(substitution, sourceCode, new Set(seenVariables));
        if (resolved === undefined) {
          return undefined;
        }
        value += resolved;
      }
    }
    return value;
  }

  if (expression?.type === 'BinaryExpression' && expression.operator === '+') {
    const left = staticString(expression.left, sourceCode, new Set(seenVariables));
    const right = staticString(expression.right, sourceCode, new Set(seenVariables));
    return left === undefined || right === undefined ? undefined : left + right;
  }

  if (expression?.type === 'Identifier') {
    const initializer = directInitializer(expression, sourceCode, seenVariables);
    return initializer === undefined ? undefined : staticString(initializer, sourceCode, seenVariables);
  }

  return undefined;
}

function propertyKeyName(property, sourceCode) {
  return property.computed
    ? staticString(property.key, sourceCode)
    : property.key.type === 'Identifier'
      ? property.key.name
      : String(property.key.value);
}

function memberName(member, sourceCode, seenVariables = new Set()) {
  return member.computed
    ? staticString(member.property, sourceCode, seenVariables)
    : member.property.type === 'Identifier'
      ? member.property.name
      : undefined;
}

function isIntrinsic(node, name, sourceCode, seenVariables = new Set()) {
  const expression = unwrapExpression(node);
  if (
    expression?.type === 'MemberExpression' &&
    memberName(expression, sourceCode, new Set(seenVariables)) === name &&
    isAmbientGlobal(expression.object, sourceCode, new Set(seenVariables))
  ) {
    return true;
  }

  if (expression?.type !== 'Identifier') {
    return false;
  }

  if (isUnboundIdentifier(expression, name, sourceCode)) {
    return true;
  }

  const initializer = directInitializer(expression, sourceCode, seenVariables);
  return initializer === undefined ? false : isIntrinsic(initializer, name, sourceCode, seenVariables);
}

function isAmbientGlobal(node, sourceCode, seenVariables = new Set()) {
  const expression = unwrapExpression(node);
  return (
    isIntrinsic(expression, 'globalThis', sourceCode, new Set(seenVariables)) ||
    isIntrinsic(expression, 'global', sourceCode, seenVariables)
  );
}

function isAmbientGlobalRooted(node, sourceCode) {
  const expression = unwrapExpression(node);
  return (
    isAmbientGlobal(expression, sourceCode) ||
    (expression?.type === 'MemberExpression' && isAmbientGlobalRooted(expression.object, sourceCode))
  );
}

function mutatesAmbientGlobal(node, sourceCode) {
  const target = unwrapExpression(node);
  if (target?.type === 'Identifier') {
    return isAmbientGlobal(target, sourceCode);
  }
  if (target?.type === 'MemberExpression') {
    return isAmbientGlobalRooted(target.object, sourceCode);
  }
  if (target?.type === 'AssignmentPattern' || target?.type === 'RestElement') {
    return mutatesAmbientGlobal(target.left ?? target.argument, sourceCode);
  }
  if (target?.type === 'ArrayPattern') {
    return target.elements.some((element) => element !== null && mutatesAmbientGlobal(element, sourceCode));
  }
  if (target?.type === 'ObjectPattern') {
    return target.properties.some((property) =>
      mutatesAmbientGlobal(property.type === 'Property' ? property.value : property.argument, sourceCode),
    );
  }

  return false;
}

function destructuredMember(identifier, sourceCode, seenVariables) {
  const binding = immutableBinding(identifier, sourceCode);
  const pattern = binding?.definition.node.id;
  if (binding === undefined || pattern?.type !== 'ObjectPattern' || seenVariables.has(binding.variable)) {
    return undefined;
  }

  seenVariables.add(binding.variable);
  const property = pattern.properties.find((candidate) => {
    if (candidate.type !== 'Property') {
      return false;
    }
    const value = candidate.value.type === 'AssignmentPattern' ? candidate.value.left : candidate.value;
    return value.type === 'Identifier' && value.name === identifier.name;
  });
  if (property?.type !== 'Property') {
    return undefined;
  }

  const name = propertyKeyName(property, sourceCode);
  return name === undefined ? undefined : { name, owner: binding.definition.node.init };
}

function destructuredMutationMethod(identifier, sourceCode, seenVariables) {
  const member = destructuredMember(identifier, sourceCode, seenVariables);
  if (member === undefined) {
    return undefined;
  }

  if (isIntrinsic(member.owner, 'Object', sourceCode, new Set(seenVariables))) {
    return objectMutationMethods.has(member.name) ? member.name : undefined;
  }
  if (isIntrinsic(member.owner, 'Reflect', sourceCode, new Set(seenVariables))) {
    return reflectMutationMethods.has(member.name) ? member.name : undefined;
  }

  return undefined;
}

function mutationMethod(node, sourceCode, seenVariables = new Set()) {
  const expression = unwrapExpression(node);
  if (expression?.type === 'MemberExpression') {
    const method = memberName(expression, sourceCode, new Set(seenVariables));
    if (method !== undefined && isIntrinsic(expression.object, 'Object', sourceCode, new Set(seenVariables))) {
      return objectMutationMethods.has(method) ? method : undefined;
    }
    if (method !== undefined && isIntrinsic(expression.object, 'Reflect', sourceCode, new Set(seenVariables))) {
      return reflectMutationMethods.has(method) ? method : undefined;
    }
  }

  if (expression?.type === 'Identifier') {
    const destructured = destructuredMutationMethod(expression, sourceCode, seenVariables);
    if (destructured !== undefined) {
      return destructured;
    }
    const initializer = directInitializer(expression, sourceCode, seenVariables);
    return initializer === undefined ? undefined : mutationMethod(initializer, sourceCode, seenVariables);
  }

  return undefined;
}

function mutationTarget(call, sourceCode) {
  if (mutationMethod(call.callee, sourceCode) !== undefined) {
    return call.arguments[0];
  }

  const callee = unwrapExpression(call.callee);
  if (
    callee?.type === 'MemberExpression' &&
    memberName(callee, sourceCode) === 'call' &&
    mutationMethod(callee.object, sourceCode) !== undefined
  ) {
    return call.arguments[1];
  }

  return undefined;
}

function ambientRuntimeMember(owner, name, sourceCode) {
  const expression = unwrapExpression(owner);
  return ambientRuntimeMembers.find(({ host, members, modules }) => {
    if (!members.has(name)) {
      return false;
    }
    if (host === undefined) {
      return isAmbientGlobal(expression, sourceCode);
    }
    if (isIntrinsic(expression, host, sourceCode)) {
      return true;
    }

    const binding = expression?.type === 'Identifier' ? importedBinding(expression, sourceCode) : undefined;
    return (binding?.name === 'default' || binding?.name === '*') && modules.has(binding.module);
  })?.messageId;
}

function isModuleScope(declaration) {
  const { parent } = declaration;
  return (
    parent.type === 'Program' ||
    ((parent.type === 'ExportNamedDeclaration' || parent.type === 'ExportDefaultDeclaration') &&
      parent.parent.type === 'Program')
  );
}

/** The module-scope class that `this` names inside one of its static methods or static blocks. */
function staticThisClass(node) {
  let binder = node.parent;
  while (binder && !thisBinders.has(binder.type)) {
    binder = binder.parent;
  }

  const member = binder?.type === 'FunctionExpression' ? binder.parent : binder;
  const isStatic = member?.type === 'StaticBlock' || (member?.type === 'MethodDefinition' && member.static);
  const owner = isStatic ? member.parent.parent : undefined;
  return owner?.type === 'ClassDeclaration' && isModuleScope(owner) ? owner : undefined;
}

/**
 * The module-scope `const` declarator, class or function declaration, or
 * import at the root of a member chain. An import names another module's
 * state; a host module's object, a parameter, or a local names none.
 */
function moduleStateRoot(node, sourceCode) {
  let root = unwrapExpression(node);
  while (root?.type === 'MemberExpression') {
    root = unwrapExpression(root.object);
  }
  if (root?.type === 'ThisExpression') {
    return staticThisClass(root);
  }
  if (root?.type !== 'Identifier') {
    return undefined;
  }

  const constant = immutableBinding(root, sourceCode)?.definition.node;
  if (constant !== undefined) {
    return isModuleScope(constant.parent) ? constant : undefined;
  }

  const [definition] = variableFor(root, sourceCode)?.defs ?? [];
  if (definition?.type === 'ImportBinding') {
    // A host module exports the objects its globals name, and a global is no module's state.
    return hostModule.test(importedBinding(root, sourceCode)?.module ?? '') ? undefined : definition.node;
  }

  return (definition?.type === 'ClassName' || definition?.type === 'FunctionName') && isModuleScope(definition.node)
    ? definition.node
    : undefined;
}

/** The initializer of the static field that a `Class.field` or `this.field` receiver names. */
function staticFieldInitializer(owner, receiver) {
  if (
    receiver.type !== 'MemberExpression' ||
    receiver.computed ||
    unwrapExpression(receiver.object).type === 'MemberExpression'
  ) {
    return undefined;
  }

  return owner.body.body.find(
    (member) =>
      member.type === 'PropertyDefinition' &&
      member.static &&
      !member.computed &&
      member.key.type === receiver.property.type &&
      member.key.name === receiver.property.name,
  )?.value;
}

/** The initializer of the property that an `object.property` receiver names in an object literal. */
function objectLiteralMember(node, receiver) {
  const literal = unwrapExpression(node);
  if (
    literal?.type !== 'ObjectExpression' ||
    receiver.type !== 'MemberExpression' ||
    receiver.computed ||
    unwrapExpression(receiver.object).type !== 'Identifier'
  ) {
    return undefined;
  }

  return literal.properties.find(
    (property) =>
      property.type === 'Property' &&
      !property.computed &&
      property.key.type === 'Identifier' &&
      property.key.name === receiver.property.name,
  )?.value;
}

/** Inside a `declare` class, module, namespace, or global block. */
function isAmbient(node) {
  for (let current = node; current; current = current.parent) {
    if (current.declare === true) {
      return true;
    }
  }

  return false;
}

function constructsCollection(node) {
  const initializer = unwrapExpression(node);
  return (
    initializer?.type === 'ArrayExpression' ||
    (initializer?.type === 'NewExpression' &&
      initializer.callee.type === 'Identifier' &&
      collectionConstructors.has(initializer.callee.name))
  );
}

/** The `effect/Effect` export an expression names through `Effect.x`, a namespace import, or a named import. */
function effectExport(node, sourceCode) {
  const expression = unwrapExpression(node);
  const owner = expression?.type === 'MemberExpression' ? unwrapExpression(expression.object) : expression;
  const binding = owner?.type === 'Identifier' ? importedBinding(owner, sourceCode) : undefined;
  if (expression?.type !== 'MemberExpression') {
    return binding?.module === 'effect/Effect' ? binding.name : undefined;
  }

  return (binding?.module === 'effect' && binding.name === 'Effect') ||
    (binding?.module === 'effect/Effect' && binding.name === '*')
    ? memberName(expression, sourceCode)
    : undefined;
}

/**
 * Directly inside the function passed to `Effect.gen`, `Effect.fn`,
 * `Effect.fn(name)`, or `Effect.fnUntraced`. A nested callback may run
 * elsewhere, such as under `Effect.try`, so it is not the Effect body.
 */
function insideEffectBody(node, sourceCode) {
  let body = node.parent;
  while (body && !functionTypes.has(body.type)) {
    body = body.parent;
  }

  const call = body?.parent;
  if (call?.type !== 'CallExpression' || !call.arguments.includes(body)) {
    return false;
  }

  const builder = unwrapExpression(call.callee);
  return effectBodyBuilders.has(
    effectExport(builder?.type === 'CallExpression' ? builder.callee : builder, sourceCode),
  );
}

/** A sync Schema codec named as a member, a named import, a destructured member, or a `const` alias of one. */
function isSyncSchemaCodec(node, sourceCode, seenVariables = new Set()) {
  const expression = unwrapExpression(node);
  if (expression?.type === 'MemberExpression') {
    return syncSchemaCodecs.has(memberName(expression, sourceCode));
  }
  if (expression?.type !== 'Identifier') {
    return false;
  }
  if (
    syncSchemaCodecs.has(importedBinding(expression, sourceCode)?.name) ||
    syncSchemaCodecs.has(destructuredMember(expression, sourceCode, new Set(seenVariables))?.name)
  ) {
    return true;
  }

  const initializer = directInitializer(expression, sourceCode, seenVariables);
  return initializer !== undefined && isSyncSchemaCodec(initializer, sourceCode, seenVariables);
}

/** A sync codec applied to its schema, or a `const` alias of that: the function that throws on invalid data. */
function isSyncSchemaDecoder(node, sourceCode, seenVariables = new Set()) {
  const expression = unwrapExpression(node);
  if (expression?.type === 'CallExpression') {
    return isSyncSchemaCodec(expression.callee, sourceCode, seenVariables);
  }
  if (expression?.type !== 'Identifier') {
    return false;
  }

  const initializer = directInitializer(expression, sourceCode, seenVariables);
  return initializer !== undefined && isSyncSchemaDecoder(initializer, sourceCode, seenVariables);
}

/**
 * The `bun:test` export at the root of a member chain: a named import, a
 * member of a namespace import, or a global that `bun-types/test-globals`
 * declares and no binding shadows.
 */
function bunTestExport(node, sourceCode) {
  let root = unwrapExpression(node);
  let firstMember;
  while (root?.type === 'MemberExpression') {
    firstMember = root;
    root = unwrapExpression(root.object);
  }
  if (root?.type !== 'Identifier') {
    return undefined;
  }

  const binding = importedBinding(root, sourceCode);
  if (binding?.module === 'bun:test') {
    return binding.name === '*' && firstMember !== undefined ? memberName(firstMember, sourceCode) : binding.name;
  }

  return isUnboundIdentifier(root, root.name, sourceCode) ? root.name : undefined;
}

const noGlobalMutation = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      alias:
        'Destructured, mutable, or default-parameter aliases of the ambient global object escape static ownership tracking. Use the needed global API directly.',
      mutation:
        'Mutating the ambient global object creates ambient state. Thread the value through a service or the root model.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    const report = (node) => context.report({ node, messageId: 'mutation' });

    return {
      AssignmentExpression(node) {
        if (mutatesAmbientGlobal(node.left, sourceCode)) {
          report(node);
        } else if (
          (node.left.type === 'Identifier' || node.left.type === 'ObjectPattern') &&
          isAmbientGlobal(node.right, sourceCode)
        ) {
          context.report({ node, messageId: 'alias' });
        }
      },
      AssignmentPattern(node) {
        if (isAmbientGlobal(node.right, sourceCode)) {
          context.report({ node, messageId: 'alias' });
        }
      },
      CallExpression(node) {
        if (isAmbientGlobalRooted(mutationTarget(node, sourceCode), sourceCode)) {
          report(node);
        }
      },
      ForInStatement(node) {
        if (node.left.type !== 'VariableDeclaration' && mutatesAmbientGlobal(node.left, sourceCode)) {
          report(node);
        }
      },
      ForOfStatement(node) {
        if (node.left.type !== 'VariableDeclaration' && mutatesAmbientGlobal(node.left, sourceCode)) {
          report(node);
        }
      },
      UnaryExpression(node) {
        if (
          node.operator === 'delete' &&
          node.argument.type === 'MemberExpression' &&
          isAmbientGlobalRooted(node.argument.object, sourceCode)
        ) {
          report(node);
        }
      },
      UpdateExpression(node) {
        if (node.argument.type === 'MemberExpression' && isAmbientGlobalRooted(node.argument.object, sourceCode)) {
          report(node);
        }
      },
      VariableDeclarator(node) {
        if (
          (node.id.type === 'ObjectPattern' || node.parent.kind !== 'const') &&
          isAmbientGlobal(node.init, sourceCode)
        ) {
          context.report({ node, messageId: 'alias' });
        }
      },
    };
  },
};

const noAmbientRuntime = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      processBoundary:
        'Dynamic process or worker imports are out of profile. Keep one runtime owner, or message-pass through a justified adapter.',
      timerModule:
        'Timer-module imports expose unowned scheduling. Use Effect scheduling under the owning fiber, or a scoped signal-aware adapter.',
      timer:
        'Unowned timer work escapes structured ownership. Use Effect scheduling under the owning fiber, or a scoped signal-aware adapter.',
      microtask:
        'An unowned microtask escapes structured ownership. Run the work in a fiber that the caller owns and can interrupt.',
      sleep: 'A Bun sleep ignores interruption and virtual time. Use Effect.sleep under the owning fiber.',
      exit: 'Ending the process here skips finalizers and the runtime failure observer. Fail or interrupt the Effect and let BunRuntime.runMain own shutdown (EFF-026).',
      workingDirectory:
        'Changing the working directory mutates process-global state. Pass an explicit path to the operation that needs it.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    const report = (node, messageId) => {
      if (messageId !== undefined) {
        context.report({ node, messageId });
      }
    };
    const reportAlias = (node, pattern, value) => {
      if (pattern.type === 'ObjectPattern') {
        report(
          node,
          pattern.properties
            .map((property) =>
              property.type === 'Property'
                ? ambientRuntimeMember(value, propertyKeyName(property, sourceCode), sourceCode)
                : undefined,
            )
            .find((messageId) => messageId !== undefined),
        );
      }
    };

    // A local export names no module.
    const reportModuleMember = (node, kinds, name) => {
      const module = node.parent.source?.value;
      if (isValueSpecifier(kinds)) {
        report(
          node,
          ambientRuntimeMembers.find(({ members, modules }) => modules?.has(module) === true && members.has(name))
            ?.messageId,
        );
      }
    };

    return {
      AssignmentExpression: (node) => reportAlias(node, node.left, node.right),
      AssignmentPattern: (node) => reportAlias(node, node.left, node.right),
      ExportSpecifier: (node) =>
        reportModuleMember(node, [node.exportKind, node.parent.exportKind], exportedName(node.local)),
      ImportExpression(node) {
        const source = staticString(node.source, sourceCode);
        if (source !== undefined && timerModules.has(source)) {
          context.report({ node, messageId: 'timerModule' });
        } else if (source !== undefined && processBoundaryModules.has(source)) {
          context.report({ node, messageId: 'processBoundary' });
        }
      },
      ImportSpecifier: (node) =>
        reportModuleMember(node, [node.importKind, node.parent.importKind], exportedName(node.imported)),
      MemberExpression: (node) =>
        report(node, ambientRuntimeMember(node.object, memberName(node, sourceCode), sourceCode)),
      VariableDeclarator: (node) => reportAlias(node, node.id, node.init),
    };
  },
};

const noDefaultExport = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      defaultExport: 'Use a named export so imports and refactors keep one stable symbol name.',
    },
  },
  create(context) {
    const report = (node) => context.report({ node, messageId: 'defaultExport' });

    return {
      ExportAllDeclaration(node) {
        if (node.exported !== null && exportedName(node.exported) === 'default') {
          report(node);
        }
      },
      ExportDefaultDeclaration: report,
      ExportNamedDeclaration(node) {
        if (node.specifiers.some((specifier) => exportedName(specifier.exported) === 'default')) {
          report(node);
        }
      },
    };
  },
};

const noModuleMutableBinding = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      module:
        'Module-scope mutable binding is ambient shared state. Put the value on the owning service or root model, or use Ref inside Effect.',
      exported:
        'Exported mutable binding is a global mutable singleton. Export a constructor or provide the value as a layer instead.',
      mutation:
        'Mutating module-scope state makes it ambient shared state. Put the value on the owning service or root model, or use Ref inside Effect.',
      staticField:
        'A mutable static field is ambient shared state. Mark it readonly, or put the value on the owning service or root model.',
      staticAccessor:
        'A static accessor is mutable ambient shared state, and an accessor cannot be readonly. Put the value on the owning service or root model.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    const reportMemberWrite = (node, target) => {
      const member = unwrapExpression(target);
      if (member?.type === 'MemberExpression' && moduleStateRoot(member.object, sourceCode) !== undefined) {
        context.report({ node, messageId: 'mutation' });
      }
    };
    const reportStaticField = (node, messageId) => {
      // An ambient declaration describes another module's shape, not this module's state.
      if (node.static && !node.readonly && !isAmbient(node)) {
        context.report({ node, messageId });
      }
    };

    return {
      AccessorProperty: (node) => reportStaticField(node, 'staticAccessor'),
      AssignmentExpression: (node) => reportMemberWrite(node, node.left),
      CallExpression(node) {
        const callee = unwrapExpression(node.callee);
        if (callee?.type !== 'MemberExpression' || !collectionMutationMethods.has(memberName(callee, sourceCode))) {
          return;
        }

        // A method name proves mutation only on a collection this file constructs:
        // a module-scope `const`, a property of its object literal, or a static
        // field of a module-scope class.
        const receiver = unwrapExpression(callee.object);
        const root = moduleStateRoot(receiver, sourceCode);
        const initializer =
          root?.type === 'VariableDeclarator'
            ? receiver.type === 'Identifier'
              ? root.init
              : objectLiteralMember(root.init, receiver)
            : root?.type === 'ClassDeclaration'
              ? staticFieldInitializer(root, receiver)
              : undefined;
        if (constructsCollection(initializer)) {
          context.report({ node, messageId: 'mutation' });
        }
      },
      PropertyDefinition: (node) => reportStaticField(node, 'staticField'),
      UnaryExpression(node) {
        if (node.operator === 'delete') {
          reportMemberWrite(node, node.argument);
        }
      },
      UpdateExpression: (node) => reportMemberWrite(node, node.argument),
      VariableDeclaration(node) {
        if (node.kind === 'const') {
          return;
        }

        if (node.parent.type === 'Program') {
          context.report({ node, messageId: 'module' });
        } else if (node.parent.type === 'ExportNamedDeclaration' && node.parent.parent.type === 'Program') {
          context.report({ node, messageId: 'exported' });
        }
      },
    };
  },
};

const noExcludedTests = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      focused:
        'A focused test makes the runner skip the other tests in its file, so a green run proves nothing about them. Remove .only and select tests with the runner filter instead.',
      disabled:
        'A skipped, todo, conditional, or expected-failure test is not evidence. Repair or delete it, or except this site with the reason it cannot run.',
    },
  },
  create(context) {
    const { sourceCode } = context;

    return {
      CallExpression(node) {
        if (skippedTestRegistrars.has(bunTestExport(node.callee, sourceCode))) {
          context.report({ node, messageId: 'disabled' });
        }
      },
      MemberExpression(node) {
        const name = memberName(node, sourceCode);
        const messageId = name === 'only' ? 'focused' : disablingTestModifiers.has(name) ? 'disabled' : undefined;
        if (messageId !== undefined && testRegistrars.has(bunTestExport(node.object, sourceCode))) {
          context.report({ node, messageId });
        }
      },
    };
  },
};

const noOrDie = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      orDie:
        'orDie turns an expected failure into a defect that no caller can recover. Keep the failure in E and project it at the boundary, or except this site naming the impossible invariant or the startup-defect policy (EFF-003).',
    },
  },
  create(context) {
    const { sourceCode } = context;
    const report = (node) => context.report({ node, messageId: 'orDie' });

    return {
      ExportSpecifier(node) {
        if (
          node.parent.source &&
          isValueSpecifier([node.exportKind, node.parent.exportKind]) &&
          exportedName(node.local) === 'orDie'
        ) {
          report(node);
        }
      },
      ImportSpecifier(node) {
        if (isValueSpecifier([node.importKind, node.parent.importKind]) && exportedName(node.imported) === 'orDie') {
          report(node);
        }
      },
      MemberExpression(node) {
        if (memberName(node, sourceCode) === 'orDie') {
          report(node);
        }
      },
      Property(node) {
        if (node.parent.type === 'ObjectPattern' && propertyKeyName(node, sourceCode) === 'orDie') {
          report(node);
        }
      },
    };
  },
};

const noSyncSchemaInEffect = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      sync: 'A sync Schema codec throws inside an Effect body, so invalid data becomes a defect. Use the Effect form, such as Schema.decodeUnknownEffect or Schema.encodeEffect, to keep the SchemaError in E (EFF-020).',
    },
  },
  create(context) {
    const { sourceCode } = context;

    return {
      CallExpression(node) {
        // A decoder runs where it is applied, and inside any call it is handed to.
        const runsDecoder =
          isSyncSchemaDecoder(node.callee, sourceCode) ||
          node.arguments.some((argument) => isSyncSchemaDecoder(argument, sourceCode));
        if (runsDecoder && insideEffectBody(node, sourceCode)) {
          context.report({ node, messageId: 'sync' });
        }
      },
    };
  },
};

const noTypeScriptEmitSyntax = {
  meta: {
    type: 'problem',
    schema: [
      {
        type: 'object',
        properties: { allowNamespaces: { type: 'boolean' } },
        additionalProperties: false,
      },
    ],
    messages: {
      enum: 'Do not use TypeScript enums. Use as const objects plus union types.',
      exportAssignment: 'Do not use export =. Use ES exports.',
      importEquals: 'Do not use import =. Use standard ES imports.',
      namespace:
        'Do not use TypeScript namespaces in application or test code. Put ambient declarations in *.d.ts files and use ES modules for runtime namespacing.',
      parameterProperty: 'Do not use parameter properties. Declare fields explicitly.',
    },
  },
  create(context) {
    const allowNamespaces = context.options[0]?.allowNamespaces === true;
    const report = (node, messageId) => context.report({ node, messageId });

    return {
      TSEnumDeclaration: (node) => report(node, 'enum'),
      TSExportAssignment: (node) => report(node, 'exportAssignment'),
      TSImportEqualsDeclaration: (node) => report(node, 'importEquals'),
      TSModuleDeclaration(node) {
        if (!allowNamespaces) {
          report(node, 'namespace');
        }
      },
      TSParameterProperty: (node) => report(node, 'parameterProperty'),
    };
  },
};

const esmOnly = {
  meta: {
    type: 'problem',
    schema: [],
    messages: { commonjs: 'Do not use CommonJS module syntax. Use ES imports and exports.' },
  },
  create(context) {
    const { sourceCode } = context;
    const report = (node) => context.report({ node, messageId: 'commonjs' });

    return {
      CallExpression(node) {
        if (isUnboundIdentifier(node.callee, 'require', sourceCode)) {
          report(node);
        }
      },
      MemberExpression(node) {
        if (
          isUnboundIdentifier(node.object, 'exports', sourceCode) ||
          (isUnboundIdentifier(node.object, 'module', sourceCode) && memberName(node, sourceCode) === 'exports')
        ) {
          report(node);
        }
      },
    };
  },
};

const typeScriptSourceOnly = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      source: 'First-party application source must use .ts, .mts, .cts, or .tsx so the strict compiler gate owns it.',
    },
  },
  create(context) {
    return {
      Program(node) {
        context.report({ node, messageId: 'source' });
      },
    };
  },
};

const standardsPlugin = {
  meta: { name: 'standards-local', version: '1.0.0' },
  rules: {
    'esm-only': esmOnly,
    'no-ambient-runtime': noAmbientRuntime,
    'no-default-export': noDefaultExport,
    'no-excluded-tests': noExcludedTests,
    'no-global-mutation': noGlobalMutation,
    'no-module-mutable-binding': noModuleMutableBinding,
    'no-or-die': noOrDie,
    'no-sync-schema-in-effect': noSyncSchemaInEffect,
    'no-typescript-emit-syntax': noTypeScriptEmitSyntax,
    'typescript-source-only': typeScriptSourceOnly,
  },
};

// eslint-disable-next-line standards/no-default-export -- Oxlint and ESLint load this one plugin object through a default export.
export default standardsPlugin;
