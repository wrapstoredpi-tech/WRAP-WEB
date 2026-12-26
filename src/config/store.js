export const combosOrderable = false;

export const store = {
  name: 'WrapStore',
  combosOrderable: false,
  addressLines: ['Railway Station Rd', 'Dharmapuri, Tamil Nadu 636701', 'India'],
  addressShort: 'Railway Station Rd, Dharmapuri',
  phoneDisplay: '+91 63839 40534',
  phoneTel: '+916383940534',
  whatsappNumber: '916383940534',   // TODO confirm this number is on WhatsApp
  mapsUrl: 'https://maps.app.goo.gl/87uBpgWPiUFLCtxc6',
  mapEmbedSrc: 'https://www.google.com/maps?q=12.1253261,78.1566856&z=17&output=embed',
  lat: 12.1253261,
  lng: 78.1566856,
  hours: '10:00 AM – 9:00 PM',
  openHour: 10,    // same hours on a 24-hour clock, India time (home page open/closed line)
  closeHour: 21,
};

// Aliases for backward compatibility across existing store components
store.shortAddress = store.addressShort;
store.address = store.addressLines.join(', ');
store.phone = store.phoneDisplay;
store.whatsappUrl = store.whatsappNumber ? `https://wa.me/${store.whatsappNumber}` : '';
store.mapUrl = store.mapsUrl;
store.storeHours = store.hours;
store.onlinePaymentNote = '100% Prepaid via Razorpay (UPI, Cards, Net Banking, Wallets).';
store.productTrustLine = 'Packed and dispatched from our Dharmapuri store. 100% Prepaid via Razorpay.';
store.checkoutPaymentNotice = 'Pay securely online via Razorpay (UPI, Cards, Net Banking, Wallets).';
store.shippingPolicySummary = 'Dispatched from Dharmapuri. Standard shipping across India.';
store.returnPolicySummary = 'Replacement available for manufacturing defects or model mismatch.';

export const storeConfig = store;
export default store;
