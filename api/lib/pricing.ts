export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function calculateEtaMinutes(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restLat: number,
  restLng: number
): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = Number(haversineKm(userLat, userLng, restLat, restLng).toFixed(2));
  const travelMinutes = Math.max(5, Math.round(distanceKm * 4)); // ~15 km/h city average
  return { distanceKm, travelMinutes, etaMinutes: prepMinutes + travelMinutes };
}

export function calculateOrderTotals(subtotal: number, distanceKm: number) {
  const deliveryFee = Math.max(20, Math.round(15 + distanceKm * 6));
  const packagingFee = 15;
  const gst = Math.round((subtotal + packagingFee) * 0.05);
  const grandTotal = subtotal + deliveryFee + packagingFee + gst;
  return { subtotal, deliveryFee, packagingFee, gst, grandTotal };
}