export type DeterministicBarrier = {
  wait(): Promise<void>;
  release(): void;
};

export function createDeterministicBarrier(): DeterministicBarrier {
  let released = false;
  let resolve!: () => void;
  const waitForRelease = new Promise<void>((next) => { resolve = next; });

  return {
    wait: () => released ? Promise.resolve() : waitForRelease,
    release: () => {
      if (!released) {
        released = true;
        resolve();
      }
    },
  };
}
