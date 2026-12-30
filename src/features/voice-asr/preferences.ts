import { getSetting, getSettingSync, setSetting } from "@/db/settings";
import { AUTO_PARSE_SETTING_KEY } from "./constants";

export function getAutoParseAfterTranscribeSync(): boolean {
  return getSettingSync<boolean>(AUTO_PARSE_SETTING_KEY, false) === true;
}

export async function getAutoParseAfterTranscribe(): Promise<boolean> {
  return (await getSetting<boolean>(AUTO_PARSE_SETTING_KEY)) === true;
}

export async function setAutoParseAfterTranscribe(
  enabled: boolean,
): Promise<void> {
  await setSetting(AUTO_PARSE_SETTING_KEY, enabled);
}
