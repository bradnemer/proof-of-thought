// What an AI chat was used for. Chrome's on-device model (Gemini Nano) decides,
// or keywords where it is not available. The writer can change any label.

export const LABELS = {
  spelling: 'Spelling and grammar',
  fact: 'Fact check',
  review: 'Review',
  ideas: 'Ideas',
  drafting: 'Drafting',
};

const RULES = [
  ['spelling', /\b(spell|spelling|typo|typos|grammar|grammatical|punctuation|proofread)\b/i],
  ['fact', /\b(is it true|true that|fact|facts|accurate|accuracy|verify|correct that|source|sources|check (?:this|that|if|whether)|how many|when did|did .* really)\b/i],
  ['review', /\b(feedback|critique|critic|review|improve|weak|weakness|strength|does this (?:work|read)|what do you think|clearer|cliche|clich\u00e9)\b/i],
  ['drafting', /\b(write|rewrite|draft|generate|compose|paragraph|essay|summari[sz]e|summary|conclusion|introduction|outline for me)\b/i],
  ['ideas', /\b(ideas?|brainstorm|examples?|suggest|angles?|what are some|list of|inspiration|topics?)\b/i],
];

export function keywordLabel(prompt) {
  for (const [label, re] of RULES) if (re.test(prompt)) return label;
  return 'ideas';
}

export const NANO_SYSTEM_PROMPT =
  'You label prompts that a writer sent to an AI chat while writing a document. ' +
  'Reply with exactly one label: spelling (spelling, grammar or punctuation fixes), ' +
  'fact (checking whether a claim is true), review (feedback or critique on their writing), ' +
  'ideas (brainstorming, examples, angles), drafting (asking the AI to write text for them).';

export const NANO_SCHEMA = {
  type: 'object',
  properties: { label: { type: 'string', enum: Object.keys(LABELS) } },
  required: ['label'],
};
