/**
 * The kinds of personal data that Azure AI Language knows in its version of 1 May 2026, as it writes them (GRD-7), and what they are here.
 * https://learn.microsoft.com/en-us/rest/api/language/analyze-text/analyze-text/analyze-text?view=rest-language-analyze-text-2026-05-01#piicategory
 */
import type { ContentShape } from '../../contracts/index.ts'

/** What may stand under `categories` in the settings. `Default`: what it looks for when nobody names one. */
export const AZURE_CATEGORIES: ReadonlySet<string> = new Set(`
  ABARoutingNumber Address Age Airport All ARNationalIdentityNumber ATIdentityCard ATTaxIdentificationNumber ATValueAddedTaxNumber AUBankAccountNumber
  AUBusinessNumber AUCompanyNumber AUDriversLicenseNumber AUMedicalAccountNumber AUPassportNumber AUTaxFileNumber AzureDocumentDBAuthKey
  AzureIAASDatabaseConnectionAndSQLString AzureIoTConnectionString AzurePublishSettingPassword AzureRedisCacheString AzureSAS AzureServiceBusString
  AzureStorageAccountGeneric AzureStorageAccountKey BankAccountNumber BENationalNumber BENationalNumberV2 BEValueAddedTaxNumber BGUniformCivilNumber
  BRCPFNumber BRLegalEntityNumber BRNationalIDRG CABankAccountNumber CADriversLicenseNumber CAHealthServiceNumber CAPassportNumber
  CAPersonalHealthIdentification CASocialIdentificationNumber CASocialInsuranceNumber CHSocialSecurityNumber City CLIdentityCardNumber
  CNResidentIdentityCardNumber CreditCardNumber CVV CYIdentityCard CYTaxIdentificationNumber CZPersonalIdentityNumber CZPersonalIdentityV2 Date
  DateOfBirth DEDriversLicenseNumber Default DEIdentityCardNumber DEPassportNumber DETaxIdentificationNumber DEValueAddedNumber
  DKPersonalIdentificationNumber DKPersonalIdentificationV2 DriversLicenseNumber DrugEnforcementAgencyNumber EEPersonalIdentificationCode Email ESDNI
  ESSocialSecurityNumber ESTaxIdentificationNumber EUDebitCardNumber EUDriversLicenseNumber EUGPSCoordinates EUNationalIdentificationNumber
  EUPassportNumber EUSocialSecurityNumber EUTaxIdentificationNumber ExpirationDate FIEuropeanHealthNumber FINationalID FINationalIDV2 FIPassportNumber
  FRDriversLicenseNumber FRHealthInsuranceNumber FRNationalID FRPassportNumber FRSocialSecurityNumber FRTaxIdentificationNumber FRValueAddedTaxNumber
  GovernmentIssuedId GPE GRNationalIDCard GRNationalIDV2 GRTaxIdentificationNumber HKIdentityCardNumber HRIdentityCardNumber HRNationalIDNumber
  HRPersonalIdentificationNumber HRPersonalIdentificationOIBNumberV2 HUPersonalIdentificationNumber HUTaxIdentificationNumber HUValueAddedNumber
  IDIdentityCardNumber IEPersonalPublicServiceNumber IEPersonalPublicServiceNumberV2 ILBankAccountNumber ILNationalID INPermanentAccount
  InternationalBankingAccountNumber INUniqueIdentificationNumber IPAddress ITDriversLicenseNumber ITFiscalCode ITValueAddedTaxNumber JPBankAccountNumber
  JPDriversLicenseNumber JPMyNumberCorporate JPMyNumberPersonal JPPassportNumber JPResidenceCardNumber JPResidentRegistrationNumber
  JPSocialInsuranceNumber KRDriversLicenseNumber KRPassportNumber KRResidentRegistrationNumber KRSocialSecurityNumber LicensePlate Location
  LTPersonalCode LUNationalIdentificationNumberNatural LUNationalIdentificationNumberNonNatural LVPersonalCode MTIdentityCardNumber MTTaxIDNumber
  MYIdentityCardNumber NationalId NLCitizensServiceNumber NLCitizensServiceNumberV2 NLTaxIdentificationNumber NLValueAddedTaxNumber NOIdentityNumber
  NZBankAccountNumber NZDriversLicenseNumber NZInlandRevenueNumber NZMinistryOfHealthNumber NZSocialWelfareNumber Organization PassportNumber Password
  Person PhoneNumber PHUnifiedMultiPurposeIDNumber PIN PLIdentityCard PLNationalID PLNationalIDV2 PLPassportNumber PLREGONNumber
  PLTaxIdentificationNumber PTCitizenCardNumber PTCitizenCardNumberV2 PTTaxIdentificationNumber ROPersonalNumericalCode RUPassportNumberDomestic
  RUPassportNumberInternational SANationalID SENationalID SENationalIDV2 SEPassportNumber SETaxIdentificationNumber
  SGNationalRegistrationIdentityCardNumber SITaxIdentificationNumber SIUniqueMasterCitizenNumber SKPersonalNumber SortCode SQLServerConnectionString
  State SWIFTCode THPopulationIdentificationCode TRNationalIdentificationNumber TWNationalID TWPassportNumber TWResidentCertificate
  UAPassportNumberDomestic UAPassportNumberInternational UKDriversLicenseNumber UKElectoralRollNumber UKNationalHealthNumber UKNationalInsuranceNumber
  UKUniqueTaxpayerNumber URL USBankAccountNumber USDriversLicenseNumber USIndividualTaxpayerIdentification USMedicareBeneficiaryId
  USSocialSecurityNumber USUKPassportNumber VehicleIdentificationNumber VIN ZAIdentificationNumber ZipCode`.trim().split(/\s+/))

/** What it looks for only when somebody names it: its documents call these new ones. */
export const ONLY_NAMED: ReadonlySet<string> = new Set(['Airport', 'City', 'State', 'GPE', 'Location', 'DateOfBirth', 'DriversLicenseNumber', 'LicensePlate', 'PassportNumber', 'Password', 'VIN', 'BankAccountNumber', 'SortCode', 'CASocialIdentificationNumber', 'KRDriversLicenseNumber', 'KRPassportNumber', 'KRSocialSecurityNumber', 'USMedicareBeneficiaryId', 'ZipCode'])

const PLACE: readonly ContentShape[] = ['town', 'country', 'region']
/** The first one that fits holds. */
const KINDS: ReadonlyArray<readonly [readonly ContentShape[], RegExp]> = [
  [['name'], /^Person$/],
  [['job'], /^PersonType$/],
  [['organisation'], /^Organization$/],
  [['town'], /^City$/],
  [['region'], /^State$/],
  // a town, a country or a part of one, and it does not say which
  [PLACE, /^(GPE|Location|Airport)$/],
  [['address'], /^(Address|ZipCode)$/],
  [['email'], /^Email$/],
  [['phone'], /^PhoneNumber$/],
  [['link'], /^URL$/],
  [['ip_address'], /^IPAddress$/],
  [['birth_date'], /^DateOfBirth$/],
  [['date'], /^(Date|DateTime|ExpirationDate)$/],
  [['age'], /^Age$/],
  [['card'], /^(CreditCardNumber|EUDebitCardNumber)$/],
  [['iban'], /^InternationalBankingAccountNumber$/],
  [['bank_code'], /^(ABARoutingNumber|SWIFTCode|SortCode)$/],
  [['us_ssn'], /^USSocialSecurityNumber$/],
  [['secret'], /^(Password|PIN|CVV|Azure\w+|SQLServerConnectionString)$/],
  // the number of a car leads to its owner as its plate does
  [['number_plate'], /^(LicensePlate|VIN|VehicleIdentificationNumber)$/],
  [['location'], /^EUGPSCoordinates$/],
  [['health_id'], /(Health|Medical|Medicare)/],
  [['passport'], /Passport/],
  [['driving_licence'], /DriversLicense/],
  [['tax_id'], /(Tax|ValueAdded|InlandRevenue|FiscalCode|PermanentAccount|AUBusinessNumber|AUCompanyNumber|LegalEntity|REGON|MyNumberCorporate|NonNatural)/],
  [['national_id'], /(National|Identity|Identification|Social|Personal|Residen|Citizen|Civil|CPF|MyNumber|ESDNI|GovernmentIssuedId|MultiPurposeID|ElectoralRoll)/],
]

/** Several, when it does not say which of them it is. None: a kind that we do not have. */
export const kindsOfAzure = (category: string): readonly ContentShape[] => KINDS.find(([, names]) => names.test(category))?.[0] ?? []

/** The kinds that it can find with these names in the settings. */
export function kindsOf(categories: readonly string[]): ReadonlySet<ContentShape> {
  const named = categories.length === 0 ? ['Default'] : categories
  const all = named.flatMap((name) => (name === 'All' ? [...AZURE_CATEGORIES] : name === 'Default' ? [...AZURE_CATEGORIES].filter((one) => !ONLY_NAMED.has(one)) : [name]))
  return new Set(all.flatMap(kindsOfAzure))
}
