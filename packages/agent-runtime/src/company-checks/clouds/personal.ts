/**
 * The names that the services give to personal data, as our kinds. What is not here has no kind of ours.
 *
 * - Amazon: https://docs.aws.amazon.com/bedrock/latest/userguide/guardrails-sensitive-filters.html
 * - Google: https://docs.cloud.google.com/sensitive-data-protection/docs/infotypes-reference
 */
import type { ContentShape } from '../../contracts/index.ts'

const NAMES: ReadonlyArray<readonly [ContentShape, RegExp]> = [
  ['card', /^(CREDIT_CARD_(NUMBER|DATA)|CREDIT_DEBIT_CARD_NUMBER)$/],
  ['iban', /^(IBAN_CODE|INTERNATIONAL_BANK_ACCOUNT_NUMBER)$/],
  ['us_ssn', /^US_SOCIAL_SECURITY_NUMBER$/],
  ['email', /^EMAIL(_ADDRESS)?$/],
  ['phone', /^PHONE(_NUMBER)?$/],
  ['secret', /^(PASSWORD|PIN|WEAK_PASSWORD_HASH|AUTH_TOKEN|ENCRYPTION_KEY|JSON_WEB_TOKEN|HTTP_COOKIE|BASIC_AUTH_HEADER|XSRF_TOKEN|STORAGE_SIGNED_URL|OAUTH_CLIENT_SECRET|SSL_CERTIFICATE|AWS_(CREDENTIALS|ACCESS_KEY|SECRET_KEY)|AZURE_AUTH_TOKEN|GCP_(API_KEY|CREDENTIALS))$/],
  ['name', /^(NAME|(PERSON|FIRST|LAST|MALE|FEMALE)_NAME)$/],
  ['address', /^(ADDRESS|STREET_ADDRESS)$/],
  ['birth_date', /^DATE_OF_BIRTH$/],
  ['user_name', /^USERNAME$/],
  ['bank_code', /^(SWIFT_CODE|US_BANK_ROUTING_(NUMBER|MICR))$/],
  ['health_id', /(^|_)(HEALTH_(SERVICE_)?NUMBER|HEALTHCARE_NUMBER|HEALTHCARE_NPI|NHS_NUMBER|MEDICARE\w*)$/],
  ['passport', /(^|_)PASSPORT(_NUMBER)?$/],
  ['driving_licence', /^(DRIVER_ID|\w+_DRIVERS?_LICEN[CS]E(_NUMBER)?|DRIVERS?_LICEN[CS]E_NUMBER)$/],
  ['number_plate', /^(LICENSE_PLATE|\w+_LICENSE_PLATE(_NUMBER)?)$/],
  ['tax_id', /(^|_)(TAX(PAYER)?_(IDENTIFICATION|REFERENCE|ID)\w*|TAXPAYER\w*|PAN_INDIVIDUAL|NIF_NUMBER|EMPLOYER_IDENTIFICATION_NUMBER)$/],
  ['national_id', /(^|_)(IDENTITY_CARD_NUMBER|NATIONAL_ID(_NUMBER|ENTIFICATION_NUMBER|ENTITY_NUMBER)?|NATIONAL_INSURANCE_NUMBER|SOCIAL_INSURANCE_NUMBER|AADHAAR_INDIVIDUAL|CPF_NUMBER|BSN_NUMBER|NIR|CURP_NUMBER|PESEL_NUMBER|DNI_NUMBER|FISCAL_CODE\w*)$/],
  ['ip_address', /^IP_ADDRESS$/],
  ['mac_address', /^MAC_ADDRESS(_LOCAL)?$/],
  ['location', /^LOCATION_COORDINATES$/],
  ['link', /^(URL|DOMAIN_NAME)$/],
  ['date', /^DATE$/],
  ['time', /^TIME$/],
  ['age', /^AGE$/],
  ['town', /^(CITY|LOCATION_CITY)$/],
  ['country', /^(COUNTRY|LOCATION_COUNTRY)$/],
  ['region', /^(STATE|LOCATION_(STATE|ADMINISTRATIVE))$/],
  ['organisation', /^ORGANIZATION_NAME$/],
  ['job', /^JOB_TITLE$/],
  ['device_number', /^(IMEI_HARDWARE_ID|ICCID_NUMBER|IMSI_ID|ADVERTISING_ID)$/],
]

export const shapeOf = (name: string): ContentShape | null => NAMES.find(([, names]) => names.test(name))?.[0] ?? null
