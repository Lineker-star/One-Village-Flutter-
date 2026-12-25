/**
 * Resolves with `promise`'s value, or with `fallback` if it fails or takes longer than `ms`.
 * Used where the app must not wait forever, such as the start-up session check: on a stalled
 * mobile connection the screen would otherwise stay empty.
 */
export function settleWithin<T, F>(promise: Promise<T>, ms: number, fallback: F): Promise<T | F> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}
