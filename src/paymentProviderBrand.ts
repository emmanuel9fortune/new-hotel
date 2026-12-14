export const paymentProviderBrand = {
  paystack: {
    name: "Paystack",
    logo: "https://upload.wikimedia.org/wikipedia/commons/f/f9/Paystack_Logo.svg",
    color: "#00c3f7",
    tint: "#effaff",
  },
  flutterwave: {
    name: "Flutterwave",
    logo: "https://flutterwave.com/brand/Logo%20pack/Logo_FullColor.svg",
    color: "#f5a623",
    tint: "#fff8ed",
  },
  globalpay: {
    name: "GlobalPay",
    logo: "https://pbs.twimg.com/profile_images/1462244099428274180/morhgSEG_400x400.jpg",
    color: "#d64b47",
    tint: "#fff4f2",
  },
  monnify: {
    name: "Monnify",
    logo: "https://developers.monnify.com/png/monnify-logo.png",
    color: "#7145d6",
    tint: "#f7f3ff",
  },
} as const;

export type PaymentProviderCode = keyof typeof paymentProviderBrand;
