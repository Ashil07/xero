import { describe, expect, test } from "vitest";
import { checkAccess, readMember, type Member } from "./shop-access";

const owner: Member = { shopId: "s1", shopName: "Shop", shopSlug: "shop", role: "owner" };
const staff: Member = { ...owner, role: "staff" };

describe("checkAccess", () => {
  test("staff cannot reach owner-only settings", () => {
    expect(checkAccess(true, staff, "owner")).toBe("owner-only");
  });
  test("staff can reach pages for every member", () => {
    expect(checkAccess(true, staff, "member")).toBeNull();
  });
  test("the owner can reach everything", () => {
    expect(checkAccess(true, owner, "owner")).toBeNull();
    expect(checkAccess(true, owner, "member")).toBeNull();
  });
  test("a login that is not in a shop, such as a shop PC, is refused", () => {
    expect(checkAccess(true, null, "member")).toBe("not-member");
    expect(checkAccess(true, null, "owner")).toBe("not-member");
  });
  test("signed out comes first, whatever the role", () => {
    expect(checkAccess(false, owner, "owner")).toBe("signed-out");
    expect(checkAccess(false, null, "member")).toBe("signed-out");
  });
});

describe("readMember", () => {
  const row = { role: "owner", shop_id: "s1", shops: { name: "Shop", slug: "shop" } };

  test("reads a membership row", () => {
    expect(readMember([row])).toEqual(owner);
    expect(readMember([{ ...row, role: "staff" }])).toEqual(staff);
  });
  test("no rows means not a member", () => {
    expect(readMember([])).toBeNull();
    expect(readMember(null)).toBeNull();
  });
  test("an unknown role is never treated as owner or staff", () => {
    expect(readMember([{ ...row, role: "admin" }])).toBeNull();
    expect(readMember([{ ...row, role: undefined }])).toBeNull();
  });
  test("a missing shop is refused", () => {
    expect(readMember([{ ...row, shops: null }])).toBeNull();
  });
});
