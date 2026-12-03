/**
 * Negative contract: source syntax stays erasable, so the transpiler owns the
 * JavaScript output. The compiler rejects each form below.
 */
export enum Status {
  Ready,
}

export namespace RuntimeState {
  export const ready = true;
}

export class Service {
  constructor(readonly value: number) {}
}
