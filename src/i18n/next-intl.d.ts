// Typed keys: useTranslations()/t() only accept keys that exist in the English messages, so a typo
// fails the build instead of showing the raw key on screen.
import en from "@/messages/en.json";

declare module "next-intl" {
  interface AppConfig {
    Messages: typeof en;
  }
}
