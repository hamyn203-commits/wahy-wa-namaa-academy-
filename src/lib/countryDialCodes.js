export const COUNTRY_DIAL_CODES = Object.freeze({
  EG: '+20',
  SA: '+966',
  AE: '+971',
  KW: '+965',
  QA: '+974',
  BH: '+973',
  OM: '+968',
  JO: '+962',
  US: '+1',
  CA: '+1',
  GB: '+44',
  DE: '+49',
  FR: '+33',
  TR: '+90',
  MY: '+60',
  ID: '+62',
  MA: '+212',
  DZ: '+213',
  TN: '+216',
  SD: '+249',
  IQ: '+964',
  LB: '+961',
  PS: '+970',
  YE: '+967',
  NL: '+31',
  SE: '+46',
  AU: '+61',
});

export function dialCodeForCountry(countryCode) {
  const code = String(countryCode || '').trim().toUpperCase();
  return COUNTRY_DIAL_CODES[code] || '+20';
}
