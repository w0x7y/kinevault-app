export const securityQuestions = [
  { id: "first_pet", prompt: "What was the name of your first pet?" },
  { id: "birth_city", prompt: "What city were you born in?" },
  { id: "childhood_nickname", prompt: "What was your childhood nickname?" },
  { id: "first_school", prompt: "What was the name of your first school?" },
  { id: "favorite_teacher", prompt: "What was the last name of your favorite teacher?" },
  { id: "first_car", prompt: "What was the make or model of your first car?" },
] as const;

export type SecurityQuestionId = (typeof securityQuestions)[number]["id"];

const questionIds = new Set<string>(securityQuestions.map((item) => item.id));

export function isSecurityQuestionId(value: unknown): value is SecurityQuestionId {
  return typeof value === "string" && questionIds.has(value);
}

export function securityQuestionPrompt(id: SecurityQuestionId): string {
  return securityQuestions.find((item) => item.id === id)!.prompt;
}

export function normalizeSecurityAnswer(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function isValidSecurityAnswer(value: string): boolean {
  const normalized = normalizeSecurityAnswer(value);
  return normalized.length >= 2 && normalized.length <= 100;
}
