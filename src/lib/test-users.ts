/** Legacy compatibility: a member's name never determines whether they are test data. */
export const TEST_USER_NAMES: string[] = [];
export const excludeTestUsers = { deletedAt: null };
export function isTestUser(_name: string): boolean { return false; }
