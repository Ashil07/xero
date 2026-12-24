/** Something is wrong with the file itself, so trying again will not help. The message is for the customer. */
export class FileProblem extends Error {}

export const LOCKED_PDF = "This PDF is locked. Open it, choose Print, then Save as PDF, and choose the new file here.";
export const DAMAGED_PDF = "This PDF is damaged and cannot be opened. Choose another one.";
export const DAMAGED_PHOTO = "This photo is damaged. Choose another one.";
