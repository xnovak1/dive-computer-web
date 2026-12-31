import { clearTimeout, setTimeout } from "node:timers";

/** Waits for a promise, but after so many seconds returns something else instead. */
export async function limitTime(promise, seconds, getInstead) {
  let timer;
  const limit = new Promise((resolve) => {
    timer = setTimeout(resolve, seconds * 1000);
  }).then(getInstead);
  try {
    return await Promise.race([promise, limit]);
  } finally {
    clearTimeout(timer);
  }
}
