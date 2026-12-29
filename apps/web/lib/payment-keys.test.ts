import { expect, test } from "vitest";
import { parsePaymentKeys } from "./payment-keys";

const good = { keyId: "rzp_test_AbC123", keySecret: "s3cretS3cretS3cret" };
const error = (changes: object) => {
  const result = parsePaymentKeys({ ...good, ...changes });
  return result.ok ? null : result.error;
};

test("keys are read, without the spaces that copying takes along", () => {
  expect(parsePaymentKeys(good)).toEqual({ ok: true, value: good });
  expect(parsePaymentKeys({ keyId: ` ${good.keyId}\n`, keySecret: `\t${good.keySecret} `, webhookSecret: "x" })).toEqual({ ok: true, value: good });
});

test("live keys are refused until real payments are allowed", () => {
  expect(error({ keyId: "rzp_live_AbC123" })).toContain("Real payments are not possible yet");
});

test("a wrong key says which box to fix", () => {
  for (const keyId of ["rzp_test_", "AbC123", "rzp_test_Ab C", "RZP_TEST_AbC"]) expect(error({ keyId })).toContain("Key Id is not complete");
  for (const keySecret of ["short", "two words here", "x".repeat(101)]) expect(error({ keySecret })).toContain("Key Secret is not complete");
  expect(error({ keySecret: good.keyId })).toContain("has a Key Id in it");
  for (const changes of [{ keyId: "" }, { keySecret: "  " }, { keyId: null }, { keySecret: 5 }]) expect(error(changes)).toBe("Enter the Key Id and the Key Secret.");
  for (const body of [null, "text", [], undefined]) expect(parsePaymentKeys(body).ok).toBe(false);
});

test("no message repeats what was typed", () => {
  for (const typed of ["my secret value", "x".repeat(120)]) expect(error({ keySecret: typed })).not.toContain(typed);
});
