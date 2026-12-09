// I10: Oracle keeps a name written without quotes in upper case (ibs.z#cit_in_request is IBS.Z#CIT_IN_REQUEST);
// a name in double quotes is kept as written ("MixedCase" -> MixedCase). DWH reads the source with quoted names,
// so the object of an Oracle source is saved exactly as Oracle stores it.
export function oracleIdentifier(text: string): string {
  const value = text.trim()

  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    return value.slice(1, -1)
  }

  return value.toUpperCase()
}
