import { expect, test } from 'bun:test';
import { Cause, Data, Effect } from 'effect';

import { makeOperationController } from '../support/operation-controller.js';
import { makeRuntimeLeaseOwner } from '../support/runtime-lease.js';

class OperationRejected extends Data.TaggedError('OperationRejected') {}

// Publication follows a completed fiber within microtasks, which all drain
// before a timer fires. Waiting on the controller instead would revoke
// publication itself and hide a faulty `interrupt`.
const settled = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const makeController = () => {
  const failures: Cause.Cause<unknown>[] = [];

  return {
    controller: makeOperationController((cause) => {
      failures.push(cause);
    }),
    failures,
  };
};

test('interrupt revokes publication even when underlying work ignores cancellation', async () => {
  const started = Promise.withResolvers<undefined>();
  const completion = Promise.withResolvers<string>();
  const underlyingFinished = Promise.withResolvers<undefined>();
  const published: string[] = [];
  const { controller, failures } = makeController();

  controller.start(
    Effect.tryPromise(() => {
      started.resolve(undefined);

      return completion.promise.then((value) => {
        underlyingFinished.resolve(undefined);
        return value;
      });
    }),
    (value) => {
      published.push(value);
    },
  );

  await started.promise;
  controller.interrupt();
  completion.resolve('stale-result');
  await underlyingFinished.promise;
  await settled();

  expect(published).toEqual([]);
  expect(failures).toEqual([]);
  await controller.interruptAndWait();
});

test('interrupt revokes publication synchronously when the operation already succeeded', async () => {
  // The fiber completes before interrupt is called, so fiber interruption cannot
  // suppress this result. Only the synchronous publication revocation can.
  const published: string[] = [];
  const { controller, failures } = makeController();

  controller.start(Effect.succeed('completed-before-interrupt'), (value) => {
    published.push(value);
  });
  controller.interrupt();
  await settled();

  expect(published).toEqual([]);
  expect(failures).toEqual([]);
  await controller.interruptAndWait();
});

test('replaceWith waits for the previous finalizer before starting replacement work', async () => {
  const acquired = Promise.withResolvers<undefined>();
  const finalizerStarted = Promise.withResolvers<undefined>();
  const releaseFinalizer = Promise.withResolvers<undefined>();
  const replacementStarted = Promise.withResolvers<undefined>();
  let replacementHasStarted = false;
  const { controller } = makeController();
  const previous = Effect.acquireRelease(
    Effect.sync(() => {
      acquired.resolve(undefined);
    }),
    () =>
      Effect.promise(() => {
        finalizerStarted.resolve(undefined);
        return releaseFinalizer.promise;
      }),
  ).pipe(Effect.andThen(Effect.never), Effect.scoped);

  controller.start(previous, () => undefined);
  await acquired.promise;

  const replacement = controller.replaceWith(
    Effect.sync(() => {
      replacementHasStarted = true;
      replacementStarted.resolve(undefined);
      return 'replacement-result';
    }),
    () => undefined,
  );

  await finalizerStarted.promise;
  expect(replacementHasStarted).toBe(false);

  releaseFinalizer.resolve(undefined);
  await replacement;
  await replacementStarted.promise;

  expect(replacementHasStarted).toBe(true);
  await controller.interruptAndWait();
});

test('owner interruption revokes a replacement waiting for the old finalizer', async () => {
  const acquired = Promise.withResolvers<undefined>();
  const finalizing = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  let replacementStarted = false;
  const published: string[] = [];
  const { controller, failures } = makeController();
  controller.start(
    Effect.acquireRelease(
      Effect.sync(() => acquired.resolve(undefined)),
      () =>
        Effect.promise(() => {
          finalizing.resolve(undefined);
          return release.promise;
        }),
    ).pipe(Effect.andThen(Effect.never), Effect.scoped),
    () => undefined,
  );
  await acquired.promise;
  const replacement = controller.replaceWith(
    Effect.sync(() => {
      replacementStarted = true;
      return 'stale replacement';
    }),
    (value) => {
      published.push(value);
    },
  );
  await finalizing.promise;
  controller.interrupt();
  release.resolve(undefined);
  await replacement;
  await controller.interruptAndWait();

  expect(replacementStarted).toBe(false);
  expect(published).toEqual([]);
  expect(failures).toEqual([]);
});

test('a nearly completed old operation cannot publish after replacement revokes it', async () => {
  const oldStarted = Promise.withResolvers<undefined>();
  const oldCompletion = Promise.withResolvers<string>();
  const oldFinished = Promise.withResolvers<undefined>();
  const replacementStarted = Promise.withResolvers<undefined>();
  const published: string[] = [];
  const { controller } = makeController();

  controller.start(
    Effect.tryPromise(() => {
      oldStarted.resolve(undefined);

      return oldCompletion.promise.finally(() => oldFinished.resolve(undefined));
    }),
    (value) => {
      published.push(value);
    },
  );
  await oldStarted.promise;

  const replacement = controller.replaceWith(
    Effect.sync(() => {
      replacementStarted.resolve(undefined);
      return 'new-result';
    }),
    (value) => {
      published.push(value);
    },
  );
  oldCompletion.resolve('old-result');

  await replacement;
  await oldFinished.promise;
  await replacementStarted.promise;
  await controller.interruptAndWait();

  expect(published).not.toContain('old-result');
});

test('only the latest queued replacement starts and awaited interruption revokes it', async () => {
  for (const cancel of [false, true]) {
    const started = Promise.withResolvers<undefined>();
    const finalizing = Promise.withResolvers<undefined>();
    const release = Promise.withResolvers<undefined>();
    const replacements: string[] = [];
    const { controller, failures } = makeController();
    controller.start(
      Effect.acquireRelease(
        Effect.sync(() => started.resolve(undefined)),
        () =>
          Effect.promise(() => {
            finalizing.resolve(undefined);
            return release.promise;
          }),
      ).pipe(Effect.andThen(Effect.never), Effect.scoped),
      () => undefined,
    );
    await started.promise;
    const first = controller.replaceWith(
      Effect.sync(() => replacements.push('first')),
      () => undefined,
    );
    await finalizing.promise;
    const latest = controller.replaceWith(
      Effect.sync(() => replacements.push('latest')),
      () => undefined,
    );
    const interrupted = cancel ? controller.interruptAndWait() : Promise.resolve();
    release.resolve(undefined);
    await Promise.all([first, latest, interrupted]);
    await controller.interruptAndWait();

    expect(replacements).toEqual(cancel ? [] : ['latest']);
    expect(failures).toEqual([]);
  }
});

test('the operation owner observes expected failures and defects but not interruption', async () => {
  const firstFailure = Promise.withResolvers<Cause.Cause<unknown>>();
  const secondFailure = Promise.withResolvers<Cause.Cause<unknown>>();
  const observed: Cause.Cause<unknown>[] = [];
  const controller = makeOperationController((cause) => {
    observed.push(cause);
    (observed.length === 1 ? firstFailure : secondFailure).resolve(cause);
  });

  controller.start(Effect.fail(new OperationRejected()), () => undefined);
  const expectedCause = await firstFailure.promise;
  expect(expectedCause.reasons.filter(Cause.isFailReason).map(({ error }) => error)).toEqual([new OperationRejected()]);

  controller.start(Effect.die('defect-sentinel'), () => undefined);
  const defectCause = await secondFailure.promise;
  expect(defectCause.reasons.filter(Cause.isDieReason).map(({ defect }) => defect)).toEqual(['defect-sentinel']);

  controller.start(Effect.never, () => undefined);
  await controller.interruptAndWait();
  expect(observed).toHaveLength(2);
});

test('a throwing publish callback reaches the failure observer as a defect', async () => {
  const observed = Promise.withResolvers<Cause.Cause<unknown>>();
  const controller = makeOperationController((cause) => {
    observed.resolve(cause);
  });

  controller.start(Effect.succeed('value'), () => {
    throw new Error('unsafe-publish-detail');
  });
  const cause = await observed.promise;

  expect(cause.reasons.filter(Cause.isDieReason).map(({ defect }) => defect)).toEqual([
    'operation-controller-observer-defect',
  ]);
  controller.start(Effect.void, () => undefined);
  await controller.interruptAndWait();
});

test('Strict Mode retain-release-remount reuses and does not prematurely dispose the runtime', async () => {
  const created: object[] = [];
  const disposed: object[] = [];
  const owner = makeRuntimeLeaseOwner(
    () => {
      const runtime = {};
      created.push(runtime);
      return runtime;
    },
    (runtime) => {
      disposed.push(runtime);
      return Promise.resolve();
    },
    () => {
      throw new Error('Runtime disposal unexpectedly failed.');
    },
  );

  const firstMount = owner.retain();
  firstMount.release();
  const strictModeRemount = owner.retain();
  await Promise.resolve();

  expect(strictModeRemount.value).toBe(firstMount.value);
  expect(created).toHaveLength(1);
  expect(disposed).toEqual([]);

  strictModeRemount.release();
  await Promise.resolve();
  await owner.shutdown();

  expect(disposed).toEqual([firstMount.value]);
});

test('a lease released after shutdown does not count against the next runtime', async () => {
  const disposed: number[] = [];
  let created = 0;
  const owner = makeRuntimeLeaseOwner(
    () => {
      created += 1;
      return created;
    },
    (runtime) => {
      disposed.push(runtime);
      return Promise.resolve();
    },
    () => {
      throw new Error('Runtime disposal unexpectedly failed.');
    },
  );

  const heldThroughShutdown = owner.retain();
  await owner.shutdown();
  heldThroughShutdown.release();
  owner.retain().release();
  await settled();

  expect(disposed).toEqual([1, 2]);
});

test('application shutdown waits for asynchronous runtime disposal and observes safe failure', async () => {
  const allowDisposal = Promise.withResolvers<undefined>();
  let disposalCompleted = false;
  let disposalFailures = 0;
  const owner = makeRuntimeLeaseOwner(
    () => ({ name: 'runtime' }),
    () =>
      allowDisposal.promise.then(() => {
        disposalCompleted = true;
      }),
    () => {
      disposalFailures += 1;
    },
  );
  owner.retain();

  const shutdown = owner.shutdown();
  await Promise.resolve();
  expect(disposalCompleted).toBe(false);

  allowDisposal.resolve(undefined);
  await shutdown;
  expect(disposalCompleted).toBe(true);
  expect(disposalFailures).toBe(0);

  const failingOwner = makeRuntimeLeaseOwner(
    () => ({ name: 'failing-runtime' }),
    () => Promise.reject(new Error('unsafe-disposal-detail')),
    () => {
      disposalFailures += 1;
    },
  );
  failingOwner.retain();
  await failingOwner.shutdown();

  expect(disposalFailures).toBe(1);
});
