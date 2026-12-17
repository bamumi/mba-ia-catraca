import { randomInt } from 'node:crypto';

export function isValidCardNumber(cardNumber) {
  return typeof cardNumber === 'string' && cardNumber.length === 16 && !/[^0-9]/u.test(cardNumber);
}

function randomDelay(minMs, maxMs) {
  return randomInt(minMs, maxMs + 1);
}

export function schedulePayment(cardNumber, { now = Date.now, chooseDelay = randomDelay } = {}) {
  if (!isValidCardNumber(cardNumber)) {
    throw new TypeError('Invalid simulated card number');
  }

  const suffix = cardNumber.slice(-4);
  const slow = suffix === '0003' || suffix === '0004';
  const decision = suffix === '0001' || suffix === '0003' ? 'approved' : 'declined';
  const [minMs, maxMs] = slow ? [30_000, 40_000] : [2_000, 5_000];
  const startedAt = now();
  const delay = chooseDelay(minMs, maxMs);
  if (!Number.isInteger(delay) || delay < minMs || delay > maxMs) {
    throw new RangeError('Simulated payment delay outside its window');
  }
  const dueAt = startedAt + delay;
  if (!Number.isSafeInteger(startedAt) || !Number.isSafeInteger(dueAt)) {
    throw new RangeError('Invalid simulated payment timestamp');
  }
  return { decision, dueAt };
}
