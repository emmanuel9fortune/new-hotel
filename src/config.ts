const trimTrailingSlash = (value: string) => value.replace(/\/+$/, "");

const env = import.meta.env;

export const siteConfig = {
  siteUrl: trimTrailingSlash(env.VITE_SITE_URL || "https://regalempireluxuryhotel.com"),
  apiBaseUrl: trimTrailingSlash(env.VITE_API_BASE_URL || "/api"),
  assetsBaseUrl: trimTrailingSlash(env.VITE_ASSETS_BASE_URL || "https://regalempireluxuryhotel.com/wp-content/uploads"),
  hotel: {
    name: env.VITE_HOTEL_NAME || "Regal Empire Luxury Hotel",
    address: env.VITE_HOTEL_ADDRESS || "KM 132 Auchi-Okene Expressway, Auchi, Edo State, Nigeria",
    addressShort: env.VITE_HOTEL_ADDRESS_SHORT || "KM 132 AUCHI-OKENE EXPRESSWAY, AUCHI, EDO STATE",
    email: env.VITE_HOTEL_EMAIL || "info@regalempire.org",
    primaryPhone: env.VITE_HOTEL_PRIMARY_PHONE || "+2348163529281",
    primaryPhoneDisplay: env.VITE_HOTEL_PRIMARY_PHONE_DISPLAY || "+234 816 352 9281",
    secondaryPhone: env.VITE_HOTEL_SECONDARY_PHONE || "+2347050257165",
    secondaryPhoneDisplay: env.VITE_HOTEL_SECONDARY_PHONE_DISPLAY || "+234 705 025 7165",
    logoUrl: `${trimTrailingSlash(env.VITE_ASSETS_BASE_URL || "https://regalempireluxuryhotel.com/wp-content/uploads")}/2026/05/regalempirelogo_nobg-255x255.webp`,
  },
  links: {
    maps: env.VITE_MAPS_URL || "https://maps.app.goo.gl/T3n7FaqAQtq2rFog9",
    mapEmbed: env.VITE_MAP_EMBED_URL || "https://maps.google.com/maps?iwloc=near&output=embed&q=Regal+Empire+Luxury+Hotel&t=m&z=15",
    facebook: env.VITE_SOCIAL_FACEBOOK_URL || "https://facebook.com/RegalEmpireLuxuryHotel",
    instagram: env.VITE_SOCIAL_INSTAGRAM_URL || "https://instagram.com/regalempireluxuryhotel/",
    tiktok: env.VITE_SOCIAL_TIKTOK_URL || "https://tiktok.com/@regalempireluxuryhotel._",
    privacy: env.VITE_PRIVACY_POLICY_URL || "https://regalempireluxuryhotel.com/privacy-policy/",
    cancellation: env.VITE_CANCELLATION_POLICY_URL || "https://regalempireluxuryhotel.com/cancellation-policy/",
    terms: env.VITE_TERMS_URL || "https://regalempireluxuryhotel.com/terms-and-conditions/",
    refunds: env.VITE_REFUND_POLICY_URL || "https://regalempireluxuryhotel.com/refund_policy/",
  },
};

type RuntimeSiteProfile = { name?: string | null; description?: string | null; addressLine1?: string | null; addressLine2?: string | null; city?: string | null; region?: string | null; email?: string | null; phone?: string | null; websiteUrl?: string | null; logoUrl?: string | null };
type RuntimeSiteLinks = Partial<typeof siteConfig.links>;
export type RuntimeAppearance = { accentColor?: string; darkColor?: string; seasonalDecorationsEnabled?: boolean; seasonalTheme?: "christmas" | "easter" | "salah" | "valentines" | "halloween" };

export function applyPublicSiteSettings(profile: RuntimeSiteProfile | null, links: RuntimeSiteLinks | null) {
  if (profile) {
    const address = [profile.addressLine1, profile.addressLine2, profile.city, profile.region].filter(Boolean).join(", ");
    Object.assign(siteConfig.hotel, {
      ...(profile.name ? { name: profile.name } : {}),
      ...(address ? { address, addressShort: address.toUpperCase() } : {}),
      ...(profile.email !== undefined ? { email: profile.email ?? "" } : {}),
      ...(profile.phone !== undefined ? { primaryPhone: profile.phone ?? "", primaryPhoneDisplay: profile.phone ?? "" } : {}),
      ...(profile.logoUrl !== undefined ? { logoUrl: profile.logoUrl || `${siteConfig.assetsBaseUrl}/2026/05/regalempirelogo_nobg-255x255.webp` } : {}),
    });
    if (profile.websiteUrl) siteConfig.siteUrl = trimTrailingSlash(profile.websiteUrl);
  }
  if (links) Object.assign(siteConfig.links, links);
}

export function applySiteAppearance(appearance: RuntimeAppearance | null) {
  if (!appearance || typeof document === "undefined") return;
  const root = document.documentElement;
  if (appearance.accentColor && /^#[0-9a-f]{6}$/i.test(appearance.accentColor)) root.style.setProperty("--site-accent", appearance.accentColor);
  if (appearance.darkColor && /^#[0-9a-f]{6}$/i.test(appearance.darkColor)) root.style.setProperty("--site-dark", appearance.darkColor);
  const enabled = appearance.seasonalDecorationsEnabled === true;
  root.dataset.seasonalTheme = enabled ? appearance.seasonalTheme ?? "christmas" : "none";
}
