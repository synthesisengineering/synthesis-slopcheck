import {limits} from "../article-coverage.mjs";

const compact = text => (text || "").replace(/\s+/gu," ").trim();
const excluded = "script,style,noscript,template,nav,footer,aside,[hidden],[aria-hidden=true],[inert],input[type=hidden]";
const blocks = new Set(["P","LI","DIV","SECTION","BUTTON","LABEL","OPTION","LEGEND","FIGCAPTION","TR","BR"]);
const identify = [
  ["poll",/\b(?:poll|survey)\b/i],["quiz",/\bquiz\b/i],["game",/\bgame\b/i],
  ["tool",/\b(?:toolkit|calculator)\b/i],["graphic",/\b(?:interactive map|chart|infographic|visualization)\b/i]
];

function visibleText(node) {
  if (!node) return "";
  const pieces = [];
  function read(part,depth) {
    if (part.nodeType === 3) { pieces.push(part.nodeValue); return; }
    if (part.nodeType !== 1 || depth > 220 || part.matches(excluded)) return;
    if (blocks.has(part.tagName)) pieces.push(" ");
    for (const child of part.childNodes) read(child,depth+1);
    if (blocks.has(part.tagName)) pieces.push(" ");
  }
  read(node,0);
  return compact(pieces.join(""));
}

function namedKind(value) {
  return identify.find(([,pattern])=>pattern.test(value))?.[0];
}

function kindOf(el) {
  const tag = el.tagName;
  if (tag !== "IFRAME" && ((tag === "BLOCKQUOTE" && el.classList.contains("bluesky-embed")) ||
      /^at:\/\/[^/]+\/app\.bsky\.feed\.post\/[^/?#]+$/u.test(el.getAttribute("data-bluesky-uri") || ""))) return "post";
  const marker = [el.getAttribute("data-component"),el.getAttribute("data-type"),el.getAttribute("class"),el.id]
    .filter(Boolean).join(" ").replace(/[_-]/g," ");
  if (tag === "IFRAME") {
    const src = el.getAttribute("src") || el.getAttribute("data-src") || "";
    let address;
    try { address = new URL(src,"https://example.invalid"); } catch { /* A frame may have no address. */ }
    const host = address?.hostname ?? "";
    if (host === "embed.bsky.app" && /^\/embed\/[^/]+\/app\.bsky\.feed\.post\/[^/]+\/?$/u.test(address.pathname)) return "post";
    if (/(?:^|\.)(?:youtube(?:-nocookie)?\.com|youtu\.be|vimeo\.com)$/.test(host)) return "video";
    return namedKind([marker,el.title,el.getAttribute("aria-label")].join(" ")) || "interactive";
  }
  if (tag === "VIDEO" || tag === "AUDIO" || tag === "TABLE") return tag.toLowerCase();
  if (tag === "A") return namedKind(visibleText(el)) === "tool" ? "tool" : null;
  if (tag === "IMG" || tag === "SVG" && el.getAttribute("role") === "img") return tag === "IMG" ? "image" : "graphic";
  if (tag === "CANVAS") return namedKind(marker + " " + el.getAttribute("aria-label")) || "interactive";
  if (["DIV","SECTION","FORM","FIELDSET","FIGURE"].includes(tag)) {
    return namedKind(marker + " " + (el.getAttribute("aria-label") || ""));
  }
  return null;
}

function cellSpan(cell, attribute, maximum) {
  const digits = /^\s*\+?(\d+)/u.exec(cell.getAttribute(attribute) ?? "");
  return digits ? Math.min(Number(digits[1]),maximum) : 1;
}

function cellRange(name,first,last) {
  return first === last ? name+" "+first : name+"s "+first+"–"+last;
}

const peripheral = "nav,footer,form,[role=navigation],[role=banner],[role=contentinfo],[hidden],[inert],[aria-hidden=true],template,noscript";
const promotionalMarker = /(?:^|\s)(?:ad|advert|advertisement|ad[-_](?:slot|unit|wrapper)|sponsored[-_](?:content|links)|related[-_](?:articles|stories)|newsletter[-_]signup|recirculation)(?:\s|$)/i;
const promotionalLabel = /^(?:advertisements?|advertising|sponsored (?:links|content)|related (?:articles|stories)|newsletter sign[- ]?up|most (?:read|popular))$/i;

function containingEditorialSidebar(table,root) {
  if (table.matches('[role="presentation"],[role="none"]') || table.closest(peripheral)) return null;
  let sidebar = null;
  for (let el = table; el && el !== root; el = el.parentElement) {
    if (/(?:display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse))/i.test(el.getAttribute("style") || "")) return null;
    if (promotionalMarker.test([el.id,el.getAttribute("class")].join(" ")) ||
        promotionalLabel.test(compact(el.getAttribute("aria-label")))) return null;
    if (el.tagName === "ASIDE") {
      if (el.firstElementChild?.matches("header,h1,h2,h3,h4,h5,h6") &&
          promotionalLabel.test(visibleText(el.firstElementChild))) return null;
      sidebar = el;
    }
  }
  return sidebar;
}

function isDataTable(table) {
  if (table.matches('[role="table"],[aria-label],[aria-labelledby]') || table.querySelector("caption,th,thead,td[headers]")) return true;
  if (table.querySelector("a,img,button,input,table")) return false;
  const rows = [...table.querySelectorAll("tr")];
  return rows.filter(row => [...row.children].filter(cell => cell.tagName === "TD" && visibleText(cell)).length >= 2).length >= 2;
}

// Readability discards an aside and all its descendants. Move only its data
// tables into the article flow before both the inventory and the text read.
export function retainSidebarTables(root) {
  if (!root) return;
  const bySidebar = new Map();
  for (const table of root.querySelectorAll("aside table")) {
    const sidebar = containingEditorialSidebar(table,root);
    if (!sidebar || table.parentElement?.closest("table") || !isDataTable(table)) continue;
    if (!bySidebar.has(sidebar)) bySidebar.set(sidebar,[]);
    bySidebar.get(sidebar).push(table);
  }
  for (const [sidebar,tables] of bySidebar) sidebar.replaceWith(...tables);
}

export function tableRows(table) {
  const rows = [...table.querySelectorAll("tr")].filter(row => row.closest("table") === table && !row.closest(excluded));
  const lines = [];
  let hasContent = false;
  // Keep each cell's words once. Repeating a merged value in every slot can
  // turn one count into several, and dropping its range moves a heading.
  for (let first = 0; first < rows.length;) {
    let end = first + 1;
    while (end < rows.length && rows[end].parentElement === rows[first].parentElement) end++;
    let carried = [];
    for (let row = first; row < end; row++) {
      carried = carried.filter(span => span.lastRow >= row);
      const cells = [];
      let column = 1, nextSpan = 0;
      for (const cell of rows[row].children) {
        if (!/^(TD|TH)$/.test(cell.tagName) || cell.matches(excluded)) continue;
        while (nextSpan < carried.length && carried[nextSpan].firstColumn <= column) {
          column = Math.max(column,carried[nextSpan++].lastColumn+1);
        }
        const width = Math.max(1,cellSpan(cell,"colspan",1000));
        // HTML rowspan=0 extends only to the end of this row group.
        const height = Math.min(cellSpan(cell,"rowspan",65534) || end-row,end-row);
        const text = visibleText(cell);
        if (text) hasContent = true;
        cells.push({text,firstColumn:column,lastColumn:column+width-1,lastRow:row+height-1});
        column += width;
      }
      const needsPositions = carried.length > 0 || cells.some(cell => cell.firstColumn !== cell.lastColumn || cell.lastRow !== row);
      const words = cells.map(cell => {
        if (!needsPositions) return cell.text;
        const ranges = [cellRange("column",cell.firstColumn,cell.lastColumn)];
        if (cell.lastRow > row) ranges.push(cellRange("row",row+1,cell.lastRow+1));
        return (cell.text || "Empty cell")+" ("+ranges.join(", ")+")";
      }).join(" | ");
      if (words) lines.push(words);
      const continuing = cells.filter(cell => cell.lastRow > row);
      if (continuing.length) carried = [...carried,...continuing].sort((a,b)=>a.firstColumn-b.firstColumn);
    }
    first = end;
  }
  return hasContent ? lines : [];
}

function printedPost(el) {
  const text = visibleText(el);
  const link = el.querySelector('a[href^="https://bsky.app/profile/"]');
  // A permalink, handle or credit may be all the publisher printed.
  if (text && (visibleText(el.querySelector("cite,time")) === text ||
      (link && visibleText(link) === text && (text === link.getAttribute("href") ||
      /^@[\w.-]+$|^(?:view|read|open|see)(?: (?:the|this))?(?: post)? on bluesky[.!]?$/iu.test(text))))) {
    return {label:text,text:""};
  }
  // In the standard fallback the credit follows the post's paragraphs.
  // Leave other layouts in their original order instead of guessing a byline.
  const body = [...el.children].filter(child=>child.tagName === "P").map(visibleText).filter(Boolean).join(" ");
  const credit = text.startsWith(body) ? text.slice(body.length).trim() : "";
  if (link && /^—\s*\S/u.test(credit)) return {label:credit.slice(1).trim(),text:body};
  return {label:"",text};
}

function descriptor(el,kind,near) {
  const figure = el.closest("figure");
  const caption = visibleText(figure?.querySelector("figcaption")) || visibleText(el.querySelector("caption"));
  let label = compact(el.getAttribute("aria-label") || el.getAttribute("title") || el.getAttribute("alt") ||
    visibleText(el.querySelector("legend,title")) || caption || (el.tagName === "A" ? visibleText(el) : ""));
  let text;
  if (kind === "post") {
    const printed = el.tagName === "IFRAME" ? {label:"",text:""} : printedPost(el);
    label = printed.label || label;
    text = printed.text;
  } else if (kind === "table") {
    const rows = tableRows(el);
    text = rows.length ? [caption,...rows].filter(Boolean).join("\n") : "";
  }
  else if (kind === "image" || kind === "graphic" && el.tagName === "SVG") {
    text = [...new Set([el.getAttribute("alt"),visibleText(el.querySelector("desc")),caption].filter(Boolean))].join(" · ");
  } else if (["IFRAME","VIDEO","AUDIO","CANVAS"].includes(el.tagName)) text = caption || visibleText(el);
  else text = visibleText(el);
  return {kind,label:label.slice(0,limits.label),near:near.slice(0,limits.near),text:text.slice(0,limits.text),
    clipped:label.length > limits.label || text.length > limits.text};
}

export function captionLocations(root) {
  if (!root) return [];
  const landmarks = [];
  for (const node of root.querySelectorAll("p,h1,h2,h3,h4,h5,h6,figcaption,.wp-caption-text")) {
    if (node.closest(excluded)) continue;
    const caption = node.matches("figcaption,.wp-caption-text");
    if (caption && !node.parentElement?.querySelector("img,picture")) continue;
    const text = visibleText(node);
    if (text) landmarks.push({text,caption});
  }
  return landmarks;
}

export function restorePhotoCaptions(lines,landmarks) {
  const positions = new Map(lines.map((text,i)=>[text,i]));
  const after = new Map();
  let previous = -1;
  for (const {text,caption} of landmarks) {
    const at = positions.get(text);
    if (!caption) {
      if (at !== undefined) previous = at;
      continue;
    }
    const labeled = /^(?:photo(?:graph)? )?(?:caption|cutline)\s*[:–—-]/i.test(text) ? text : "Photo caption: " + text;
    if (at !== undefined) lines[at] = labeled;
    else {
      if (!after.has(previous)) after.set(previous,[]);
      after.get(previous).push(labeled);
    }
  }
  return [...(after.get(-1) ?? []),...lines.flatMap((line,i)=>[line,...(after.get(i) ?? [])])];
}

// On a page with no article landmarks, use the original container shared by the
// paragraphs Readability kept. This still leaves frames and forms available for inspection.
export function rootForExtractedText(doc,lines) {
  const kept = new Set(lines);
  const matched = [...doc.querySelectorAll("p")].filter(p=>!p.closest(excluded) && kept.has(visibleText(p)));
  let root = matched[0]?.parentElement;
  if (!root) return null;
  for (const paragraph of matched.slice(1)) {
    while (root && !root.contains(paragraph)) root = root.parentElement;
  }
  return root;
}

export function pageComponents(root) {
  if (!root) return undefined;
  const items = [];
  let total = 0, near = "";
  function walk(el,depth,parentPost) {
    if (depth > 220 || el.matches(excluded)) return;
    if (el.tagName === "IMG" && !el.getAttribute("alt")?.trim() && !el.closest("figure") && el.closest("a")) return;
    const kind = kindOf(el);
    if (kind) {
      if (kind === "post" && el.tagName === "IFRAME" && parentPost) {
        const frame = new URL(el.getAttribute("src") || el.getAttribute("data-src"),"https://example.invalid");
        const uri = parentPost.getAttribute("data-bluesky-uri");
        if (!uri || uri.slice("at://".length) === frame.pathname.slice("/embed/".length).replace(/\/$/u,"")) return;
      }
      if (items.length < limits.items) items.push(descriptor(el,kind,near));
      total++;
      if (kind !== "post" || el.tagName === "IFRAME") return;
      parentPost = el;
    }
    if (el.tagName === "P" || /^H[1-6]$/.test(el.tagName)) {
      const words = visibleText(el);
      if (words) near = words.slice(0,limits.near);
    }
    for (const child of el.children) walk(child,depth+1,parentPost);
  }
  walk(root,0);
  return total ? {components:items,additional:total-items.length} : undefined;
}
