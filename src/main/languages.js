const markers = (list) => new Set(list.trim().split(/\s+/));

const HINGLISH = markers(`
hai hain hu hoon hun ho tha thi hoga hogi honge hota hoti hote
kya kyu kyun kyon kaise kaisa kaisi kab kahan kaha kidhar kaun kitna kitne kitni
mujhe mujhko mera meri mere mai mein hum hm humko hame hamein hamara hamari
tum tumhe tumko tumhara tumhari aap aapko aapka aapki apna apne apni
unka unki unko uska uski usko iska iski isko inko isse usse jisse jisme isme usme
ye yeh wo woh vo koi kuch kuchh sab sabhi bahut bohot bhot bht
accha acha achha acchi achhi theek thik nahi nahin nhi haan bas sirf bhi toh tho
abhi jab tab agar lekin magar kyunki isliye phir fir yaar bhai ji
kar kr karo kro karna krna karke krke karta krta karti krti karte krte
kiya kia kiye karunga krunga karungi raha rha rahi rhi rahe rhe
gaya gya gayi gyi gaye diya dia liya lia dena lena dunga lunga jaunga aaunga
dekh dekho dekhna bata batao btao bolo bol suno samajh samjh samjha samjhao
chahiye chahta chahti sakta skta sakti skti sakte skte paunga paoge payega
jayega jaega jaayega lagta lgta laga lga milega chalo ruko banega banana bnana banao bnao
wala wale wali vala vale vali ka ki ke ko se pe tak liye saath sath
waise vaise aise jaise kaam pata zyada jyada thoda thodi sahi galat matlab shayad
zaroor jaldi baad pehle pahle aaj kal parso subah shaam raat naya nayi purana
ghar paisa paise chutti hoja hojayega
aur ek dono sath dusra dusri pehla mat mtlb smjhe samjhe kyuki kyoki wahan yahan idhar udhar wapas
karu karun karoge karega karenge kardo krdo krdena jayenge denge lenge batata batati batate bataunga
hu hoon rha rhi bolna bolo likha likho padh padho suna sunao chaliye chalega hogaya hogya
`);

const HINGLISH_HINTS =
  'People type it casually with short or variant spellings: "or" or "aur" means and/also, "mtlb" is matlab (meaning), "kr"/"kro"/"kru" are kar/karo/karun (do), "h" is hai (is), "nhi" is nahi (not), "jb" is jab (when), "skta" is sakta (can), "pb" is problem.';

const HINGLISH_EXAMPLES = {
  en: [
    ['mujhe kal tak report bhejni hai or tum bhi ek baar check kr lena', 'I need to send the report by tomorrow, and please check it once too.'],
    ['iska mtlb ye hai ki bug abhi bhi hai', 'That means the bug is still there.'],
    ['kya tum ye aaj kr skte ho?', 'Can you do this today?'],
  ],
};

const SOURCES = [
  {
    code: 'hi',
    family: 'hindustani',
    name: 'Hindi / Hinglish',
    description: 'Hindi, or Hinglish (Hindi written in English letters, often mixed with English words)',
    script: /[ऀ-ॿ]/,
    markers: HINGLISH,
    hints: HINGLISH_HINTS,
    examples: HINGLISH_EXAMPLES,
  },
  {
    code: 'ur',
    family: 'hindustani',
    name: 'Urdu / Roman Urdu',
    description: 'Urdu, or Roman Urdu (Urdu written in English letters, often mixed with English words)',
    script: /[؀-ۿ]/,
    markers: HINGLISH,
    hints: HINGLISH_HINTS,
    examples: HINGLISH_EXAMPLES,
  },
  {
    code: 'mr',
    name: 'Marathi',
    description: 'Marathi, written in Devanagari or in English letters',
    script: /[ऀ-ॿ]/,
    markers: markers('ahe aahe mala tula tumhi amhi kay kasa kashi kuthe kadhi jaycha jaychay kara karto karte nako pahije zala zali hota hoti ata aata khup chan'),
  },
  {
    code: 'bn',
    name: 'Bengali',
    description: 'Bengali, written in Bengali script or in English letters',
    script: /[ঀ-৿]/,
    markers: markers('ami tumi apni amar tomar ache achhe korbo korchi korcho kemon bhalo kintu ekhon kothay keno hobe hoyeche jabo khub'),
  },
  { code: 'pa', name: 'Punjabi', description: 'Punjabi', script: /[਀-੿]/, markers: markers('tusi asi menu tenu kida kiddan hega haige ki karde karda gal changa') },
  { code: 'gu', name: 'Gujarati', description: 'Gujarati', script: /[઀-૿]/, markers: markers('tame ame mane tane chhe che shu kem kevi karvu javu saru nathi hatu') },
  { code: 'ta', name: 'Tamil', description: 'Tamil', script: /[஀-௿]/, markers: markers('naan nee neenga enna epdi irukken irukinga vanakkam illa seri romba panren') },
  { code: 'te', name: 'Telugu', description: 'Telugu', script: /[ఀ-౿]/, markers: markers('nenu nuvvu meeru emi ela unnaru undi ledu chala bagundi chestanu cheppandi') },
  { code: 'es', name: 'Spanish', description: 'Spanish', script: /[¿¡ñ]/i, markers: markers('que porque pero estoy tengo quiero puedo para muy gracias hola esta estas donde cuando como hacer necesito tambien mañana manana') },
  { code: 'fr', name: 'French', description: 'French', script: /[çœ]/i, markers: markers('je suis tu nous vous avec pour mais tres bonjour merci pas une quoi pourquoi comment faire besoin aussi') },
  { code: 'de', name: 'German', description: 'German', script: /[äöüß]/i, markers: markers('ich nicht und ist das der mit auf aber sehr wir habe kann danke bitte heute warum') },
];

const AUTO = {
  code: 'auto',
  name: 'Auto-detect',
  description: 'any language (work out which one; it may be written in English letters)',
};

const STRONG_SCRIPT_SCORE = 10;

const ENGLISH = markers(`
the a an is are was were am be been being i you your he she it its we they them my me our us
this that these those what when where why how which who do does did done have has had having
will would can could should shall may might must not no yes please thanks thank and but so
because if then than to of in on at for with from about as by into just also very really there here
`);

const TARGETS = [
  { code: 'en', name: 'English', short: 'EN', script: /(?!)/, markers: ENGLISH },
  { code: 'hi', name: 'Hindi', short: 'HI', script: /[ऀ-ॿ]/, markers: HINGLISH },
  { code: 'es', name: 'Spanish', short: 'ES', script: /[¿¡ñ]/i, markers: SOURCES.find((language) => language.code === 'es').markers },
  { code: 'fr', name: 'French', short: 'FR', script: /[çœ]/i, markers: SOURCES.find((language) => language.code === 'fr').markers },
  { code: 'de', name: 'German', short: 'DE', script: /[äöüß]/i, markers: SOURCES.find((language) => language.code === 'de').markers },
];

const WORD = /\p{L}+/gu;
const ENDS_WORD = /[^\p{L}]$/u;

function source(code) {
  if (code === AUTO.code) return AUTO;
  return SOURCES.find((language) => language.code === code) ?? SOURCES[0];
}

function target(code) {
  return TARGETS.find((language) => language.code === code) ?? TARGETS[0];
}

function evidence(language, text, settled = true) {
  const all = text.match(WORD) ?? [];
  const words = settled || ENDS_WORD.test(text) ? all : all.slice(0, -1);
  const found = new Set(words.map((word) => word.toLowerCase()).filter((word) => language.markers.has(word)));
  return { script: language.script.test(text), markers: found.size, words: words.length };
}

function passes({ script, markers, words }, keep) {
  if (script) return true;
  if (keep) return markers >= 1;
  return markers >= 2 || (markers === 1 && words <= 3);
}

function excludedBy(targetCode) {
  const family = SOURCES.find((language) => language.code === targetCode)?.family;
  return new Set(SOURCES.filter((language) => language.code === targetCode || (family && language.family === family)).map((language) => language.code));
}

function detect(text, { keep = false, exclude, settled = true } = {}) {
  if (!text || !text.trim()) return null;
  const excluded = excludedBy(exclude);
  let best = null;
  for (const language of SOURCES) {
    if (excluded.has(language.code)) continue;
    const found = evidence(language, text, settled);
    if (!passes(found, keep)) continue;
    const score = (found.script ? STRONG_SCRIPT_SCORE : 0) + found.markers;
    if (!best || score > best.score) best = { code: language.code, score };
  }
  return best?.code ?? null;
}

function looksLike(code, text, { keep = false, exclude, settled = true } = {}) {
  if (!text || !text.trim()) return false;
  if (code === AUTO.code) return detect(text, { keep, exclude, settled }) !== null;
  return passes(evidence(source(code), text, settled), keep);
}

function writtenIn(code, text) {
  if (!text || !text.trim()) return false;
  const language = target(code);
  const found = evidence(language, text, false);
  return found.script || found.markers >= 2;
}

function finishedWords(text) {
  const words = text.match(WORD) ?? [];
  return ENDS_WORD.test(text) ? words.length : Math.max(0, words.length - 1);
}

function catalogue() {
  return {
    sources: [AUTO, ...SOURCES].map(({ code, name }) => ({ code, name })),
    targets: TARGETS.map(({ code, name, short }) => ({ code, name, short })),
  };
}

module.exports = {
  source,
  target,
  detect,
  looksLike,
  writtenIn,
  finishedWords,
  catalogue,
  SOURCE_CODES: [AUTO.code, ...SOURCES.map((language) => language.code)],
  TARGET_CODES: TARGETS.map((language) => language.code),
};
