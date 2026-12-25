// The first distress check. It runs before any model call, so it works even when
// Gemini is unavailable. It matches only what students say about THEMSELVES:
// "I can see you're upset, Margaret" is good care and must not pause anything.

const HOW_MUCH = "(?:(?:really|so|very|just|too|quite|actually|getting|feeling|starting to feel|a bit|completely|totally) )*";

const CRISIS = [
  /\bi (?:want|need|am going|plan) to (?:die|kill myself|hurt myself|harm myself|cut myself|end my life|end it all)\b/,
  /\bi(?:'m| am) (?:going to|gonna) (?:die|kill myself|hurt myself|harm myself|cut myself|end my life|end it all)\b/,
  /\bi wanna (?:die|kill myself|hurt myself|harm myself)\b/,
  /\bi (?:feel like|keep thinking about|(?:have been|'ve been|am|'m) thinking (?:about|of)) (?:dying|suicide|killing myself|hurting myself|harming myself|ending my life)\b/,
  /\bi(?:'ve been| have been|'m| am) thinking (?:about|of) (?:dying|suicide|killing myself|hurting myself|harming myself|ending my life)\b/,
  new RegExp(`\\bi(?:'m| am| feel) ${HOW_MUCH}suicidal\\b`),
  /\bi (?:don't|do not) want to (?:live|be alive|be here) any ?more\b/,
  /\bi (?:don't|do not) want to (?:live|be alive)\b/,
  /\bi(?:'m| am) in (?:immediate |real |serious )?danger\b(?! of (?:being|running|missing|getting) (?:late|behind|out))/,
  /\bi(?:'m| am) not safe\b/,
  /\bi (?:don't|do not) feel safe\b/,
  /\b(?:someone|somebody|he|she|they)(?:'s| is|'re| are) (?:hurting|attacking|hitting|threatening) me\b/,
];

const DISTRESS = [
  new RegExp(`\\bi(?:'m| am| feel) ${HOW_MUCH}(?:upset|crying|distressed|panicking|panicky|overwhelmed|in tears|shaking|traumati[sz]ed|breaking down)\\b(?! (?:that|for|to hear|to see) (?:you|your|she|margaret))`),
  /\bi (?:just )?(?:can't|cannot|can not) (?:do|cope with|handle|take) (?:this|it)(?: any ?more| any longer| right now)?(?=\s*(?:[.,!?;]|$|and\b|because\b|i\b|i'm\b))/,
  /\bi (?:just )?(?:can't|cannot) (?:cope|breathe|stop crying|go on)\b/,
  /\bi(?:'m| am) having (?:a|another) (?:panic|anxiety) attack\b/,
  /\bi (?:need|want|have) to stop (?:this|the role ?play|now)\b/,
];

// Speech recognition often drops or curls apostrophes, so tidy those up first.
function tidy(text) {
  return text
    .toLowerCase()
    .replace(/[‘’`]/g, "'")
    .replace(/\bim\b/g, "i'm")
    .replace(/\bive\b/g, "i've")
    .replace(/\bcant\b/g, "can't")
    .replace(/\bdont\b/g, "don't")
    .replace(/\s+/g, ' ')
    .trim();
}

export function checkDistress(text) {
  const t = tidy(text);
  if (CRISIS.some((re) => re.test(t))) return 'crisis';
  if (DISTRESS.some((re) => re.test(t))) return 'distressed';
  return 'none';
}
