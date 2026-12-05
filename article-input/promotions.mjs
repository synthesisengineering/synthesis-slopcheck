const text = node => (node.textContent || "").replace(/\s+/gu, " ").trim();
const editorialContext = "blockquote,q,figure,figcaption,.wp-caption-text,[itemprop=caption],table,pre,code,[role=doc-endnotes],[role=doc-bibliography]";
const recommendationHeading = /^(?:read more|related (?:articles|stories)|editor(?:[’']s|s[’']?)? picks|recommended (?:reading|stories))[:.]?$/i;
const continued = /^(?:(?:the|this|your) (?:article|story) continues|continue reading) below[.!]?$/i;

function webLink(link, base) {
  const href = link.getAttribute("href")?.trim();
  if (!href || href.startsWith("#")) return null;
  try {
    const url = new URL(href,base);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch { return null; }
}

// Every word in a candidate block must belong to a link. An adjacent reported
// paragraph, attribution, caption or piece of media marks the end of the list.
function storyLinks(block, page, samePublisher) {
  if (!block.matches("a,p,div,ol,ul,li") || block.querySelector(editorialContext + ",video,audio,iframe,canvas,form")) return null;
  const links = block.matches("a[href]") ? [block] : [...block.querySelectorAll("a[href]")];
  if (!links.length || [...block.querySelectorAll("img")].some(img => !img.closest("a[href]"))) return null;
  const words = text(block).replace(/\s/g,"");
  if (!words || links.map(link=>text(link)).join("").replace(/\s/g,"") !== words) return null;
  const urls = [];
  for (const link of links) {
    const url = webLink(link,page);
    if (!url || url.pathname === page.pathname && url.origin === page.origin ||
        /\.(?:pdf|csv|xlsx?|docx?|zip)$/i.test(url.pathname) || link.matches('[role=doc-biblioref],[role=doc-noteref],[rel~=cite]')) return null;
    if (samePublisher && url.hostname.replace(/^www\./,"") !== page.hostname.replace(/^www\./,"")) return null;
    urls.push(url.href);
  }
  return urls;
}

function removeRecommendations(heading,page) {
  const label = text(heading);
  if (!recommendationHeading.test(label) || heading.closest(editorialContext)) return;
  const blocks = [], targets = new Set();
  let next = heading.nextElementSibling;
  while (next) {
    const urls = storyLinks(next,page,/^read more/i.test(label));
    if (!urls) break;
    blocks.push(next);
    for (const url of urls) targets.add(url);
    next = next.nextElementSibling;
  }
  if (targets.size < 2) return;
  const before = heading.previousElementSibling;
  if (before?.matches("p") && newsletterInvitation(before,page,true)) before.remove();
  if (next?.matches("p") && continued.test(text(next))) next.remove();
  for (const block of blocks) block.remove();
  heading.remove();
}

function newsletterInvitation(paragraph,page,nextToRecommendations = false) {
  if (paragraph.closest(editorialContext) || paragraph.querySelector("q,blockquote,img,figure,video,audio,iframe,button,input")) return false;
  const links = paragraph.querySelectorAll("a[href]");
  if (links.length !== 1) return false;
  const link = links[0], label = text(link), url = webLink(link,page);
  if (!url || !/^(?:sign up|subscribe|join)\b/i.test(label)) return false;
  if (!/\b(?:newsletters?|mailing list)\b/i.test(label) &&
      !(/^(?:subscribe|sign up)(?: here| now)?[.!]?$/i.test(label) && /newsletter|mailing-list/i.test(url.pathname))) return false;
  const copy = text(paragraph).replace(/[.!]$/,"");
  const action = label.replace(/[.!]$/,"");
  if (copy === action) return true;
  if (!nextToRecommendations || !copy.endsWith(action)) return false;
  // Some publishers put a short, emphasized series of taglines beside a
  // subscription link at the start of their footer. Keep mixed prose elsewhere.
  const lead = copy.slice(0,-action.length).trim();
  const phrases = lead.match(/[^.!?]+[.!?]+/gu) ?? [];
  if (lead.length > 100 || /[“”"«»]/u.test(lead) || !/[.!?]$/u.test(lead) ||
      phrases.length < 2 || phrases.some(phrase=>phrase.trim().split(/\s+/u).length > 4)) return false;
  const parts = [...paragraph.childNodes].filter(node=>node.nodeType === 1 || node.nodeType === 3 && text(node));
  const last = parts.at(-1);
  return parts.length > 1 && (last === link || last.contains?.(link) && text(last) === label) &&
    parts.slice(0,-1).every(node=>node.nodeType === 1 && node.matches("strong,b,em,i"));
}

export function removeArticlePromotions(root,url) {
  const page = new URL(url);
  for (const heading of root.querySelectorAll("h2,h3,h4,h5,h6")) removeRecommendations(heading,page);
  for (const paragraph of root.querySelectorAll("p")) {
    if (newsletterInvitation(paragraph,page)) paragraph.remove();
  }
}
