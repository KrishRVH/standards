import { Effect } from 'effect';

// @effect-diagnostics-next-line effect/floatingEffect:off -- the fixture proves that a stale suppression fails.
export const assigned = Effect.succeed(1);
