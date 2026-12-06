/*
 * YouTube No-Ads — Script cho Shadowrocket / Surge / Loon
 *
 * Chức năng: xoá các field quảng cáo trong response của youtubei API
 * (player, next, browse, search, reel...) để app YouTube không chèn ad.
 *
 * Cách dùng: import file này vào Shadowrocket, sau đó khai báo trong [Script]
 * của file cấu hình (xem file youtube-noads.conf).
 */

(() => {
  const BODY = $response.body;

  // Không có body hoặc body rỗng -> trả nguyên trạng
  if (!BODY || typeof BODY !== "string") {
    $done({});
    return;
  }

  // Kiểm tra nhanh: nếu không chứa từ khoá quảng cáo thì bỏ qua cho nhẹ
  const NEEDLE = /"(adPlacements|playerAds|adSlots|adBreakHeartbeatParams|pageAdConfig|adBreakServiceRenderer|adSlotRenderer|promotedSparklesWebRenderer|displayAdRenderer|adVideoRenderer)"/;
  if (!NEEDLE.test(BODY)) {
    $done({});
    return;
  }

  let root;
  try {
    root = JSON.parse(BODY);
  } catch (e) {
    // Response là protobuf hoặc không phải JSON -> không đụng vào
    $done({});
    return;
  }

  // Field mang nghĩa quảng cáo ở cấp object
  const AD_KEY = /^(adPlacements|playerAds|adSlots|adBreakHeartbeatParams|pageAdConfig|adBreakServiceRenderer|importantForAds)$/;

  // Renderer / node quảng cáo (xoá cả node khỏi mảng)
  const AD_NODE = /(adSlotRenderer|adLayoutRenderer|inFeedAdLayoutRenderer|promotedSparklesWebRenderer|promotedSparklesTextSearchRenderer|displayAdRenderer|compactPromotedVideoRenderer|adVideoRenderer|playerLegacyDesktopWatchAdsRenderer|adEntryRenderer|adBannerRenderer)$/;

  const isAdNode = (o) => {
    if (!o || typeof o !== "object" || Array.isArray(o)) return false;
    for (const k in o) {
      if (AD_NODE.test(k)) return true;
    }
    return false;
  };

  const walk = (node) => {
    if (!node || typeof node !== "object") return;

    if (Array.isArray(node)) {
      for (let i = node.length - 1; i >= 0; i--) {
        const v = node[i];
        if (isAdNode(v)) node.splice(i, 1);
        else walk(v);
      }
      return;
    }

    for (const k of Object.keys(node)) {
      if (AD_KEY.test(k)) {
        delete node[k];
        continue;
      }
      const v = node[k];
      if (isAdNode(v)) {
        delete node[k];
        continue;
      }
      walk(v);
    }
  };

  walk(root);

  $done({ body: JSON.stringify(root) });
})();