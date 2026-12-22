export const HIDDEN = '[hidden]';

const NAMES =
  'pass(?:word|wd|phrase)?|secret|token|api[-_]?key|auth(?:orization)?|cookie|credentials?|private[-_]?key|signature|jwt|otp|pin|cvv|session[-_]?(?:id|key)';
const SECRET_NAME = new RegExp(`(?:^|[-_.])(?:x-)?(?:${NAMES})$|(?:${NAMES})$`, 'i');
/** `"accessToken": "…"`, also when the quotes are escaped because it is JSON inside JSON. */
const IN_JSON = new RegExp(
  `(\\\\*"[\\w.-]*(?:${NAMES})\\\\*"\\s*:\\s*)(?:(?<slashes>\\\\*)"[\\s\\S]*?(?<!\\\\)\\k<slashes>"|-?\\d[\\d.]*)`,
  'gi',
);
const IN_ADDRESS = new RegExp(`([?&;][\\w.-]*(?:${NAMES}|key|sig|code)=)([^&#\\s"'\\\\]+)`, 'gi');
/** Ones that can be recognized by themselves, wherever they are. */
const SHAPES = [
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g,
  /\b(?:sk|pk|rk|st|ghp|gho|ghs|gsk|xai|glpat|xox[abprs])[-_][\w-]{16,}/g,
  /\bAIza[\w-]{30,}/g,
  /\bgithub_pat_\w{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];

export interface Cleaned {
  text: string;
  /** How many values were taken out. */
  hidden: number;
}

/** Takes out what looks like a secret, before anything leaves the browser. */
export function hideSecrets(text: string): Cleaned {
  let hidden = 0;
  const hide = (value: string) => {
    // A variable is already only a name, and what was hidden before does not count twice.
    if (/^\\*"?\$[A-Z][A-Z0-9_]*\\*"?$/.test(value) || value.includes(HIDDEN)) return value;
    hidden++;
    return HIDDEN;
  };
  let clean = text
    .replace(
      /\b((?:Bearer|Basic)\s+)([\w.~+/=-]{6,})/gi,
      (_all, before: string, value: string) => before + hide(value),
    )
    // user:password@ in an address
    .replace(
      /(:\/\/[^\s/:@"]*:)([^\s/@"]+)(?=@)/g,
      (_all, before: string, value: string) => before + hide(value),
    )
    // The addresses of our own app work without a password.
    .replace(
      /(\/(?:via|mock)\/)([\w-]{16})\b/g,
      (_all, before: string, value: string) => before + hide(value),
    )
    .replace(IN_ADDRESS, (_all, before: string, value: string) => before + hide(value))
    .replace(IN_JSON, (all, before: string, slashes: string | undefined) => {
      const value = all.slice(before.length);
      return hide(value) === HIDDEN ? `${before}${slashes ?? ''}"${HIDDEN}${slashes ?? ''}"` : all;
    });
  for (const shape of SHAPES) clean = clean.replace(shape, hide);
  return { text: clean, hidden };
}

/** For a header, where the name says more than the value. */
export const isSecretName = (name: string) => SECRET_NAME.test(name);

/** Enough to know which key it is, and nothing about how long it is. */
export const maskKey = (key: string) => '*'.repeat(16) + (key.length >= 16 ? key.slice(-4) : '');
