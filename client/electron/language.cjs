// The same as src/services/language.js, for the texts that come from the Electron side.
const th = require('../locales/th.json');

let getLanguage = () => 'en';

/** `getter` answers 'en' or 'th'. It is asked every time, so a change counts at once. */
const useLanguageOf = (getter) => { getLanguage = getter; };

/** All Thai texts, or nothing while the app is in English */
const getWords = () => (getLanguage() === 'th' ? th : {});

const t = (text) => getWords()[text] ?? text;

module.exports = { t, getWords, useLanguageOf };
