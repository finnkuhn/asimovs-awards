/**
 * Retry a Reddit call on temporary errors. Only for calls that are safe to repeat: submitting a post or comment
 * can fail after it was created, and a retry would then create it twice.
 */
export async function withRetry<T>(label: string, fn: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      const temporary = /RESOURCE_EXHAUSTED|13 INTERNAL|500 Internal Server Error/.test(message);
      if (!temporary || attempt >= attempts) throw error;
      console.warn(`[RETRY] ${label} failed (${attempt}/${attempts}): ${message}`);
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
}

/** Do something that may fail without stopping what comes after it */
export async function attempt(label: string, fn: () => Promise<unknown>): Promise<boolean> {
  try {
    await withRetry(label, fn);
    return true;
  } catch (error) {
    console.error(`[ERROR] ${label}:`, error);
    return false;
  }
}
