import { expect, it } from 'vitest';
import { remainingContractDays } from './contractReminder';

it('includes the threshold and expiry day, distinguishes overdue, and ignores invalid dates', () => {
  const day = Date.UTC(2028, 1, 29) / 86400000;
  expect(remainingContractDays('2028-03-30', day, 30)).toBe(30);
  expect(remainingContractDays('2028-03-31', day, 30)).toBeNull();
  expect(remainingContractDays('2028-03-31', day, 60)).toBe(31);
  expect(remainingContractDays('2028-02-29', day, 7)).toBe(0);
  expect(remainingContractDays('2028-02-28', day, 7)).toBe(-1);
  expect(remainingContractDays('2028-02-30', day, 30)).toBeNull();
  expect(remainingContractDays(null, day, 30)).toBeNull();
});
