import type { Transformer } from "@hooksmith/core";
import { NAMED_CHARACTER_REFERENCES } from "./named_character_references.ts";

/** Open Graph metadata extracted from an HTML document. */
export interface OpenGraphMetadata {
  title?: string;
  description?: string;
  image?: string;
  url?: string;
  type?: string;
  siteName?: string;
}

/** Options for parsing Open Graph metadata from HTML. */
export interface ParseOpenGraphOptions {
  baseUrl?: string | URL;
}

/** Parses Open Graph metadata from the current HTML pipeline value. */
export function parseOpenGraph(
  options: ParseOpenGraphOptions = {},
): Transformer<string, OpenGraphMetadata> {
  return {
    name: "html-parse-open-graph",
    transform(html) {
      return parseOpenGraphDocument(html, options.baseUrl);
    },
  };
}

function parseOpenGraphDocument(
  html: string,
  baseUrl?: string | URL,
): OpenGraphMetadata {
  const values = new Map<string, string>();
  const document = stripIgnoredHtml(html);

  for (
    const match of document.matchAll(
      /<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/giu,
    )
  ) {
    const attributes = parseAttributes(match[0]);
    const property = (
      attributes.get("property") ??
        attributes.get("name")
    )?.toLowerCase();
    const content = attributes.get("content");
    if (!property || content === undefined) continue;
    if (!values.has(property)) values.set(property, decodeHtml(content, true));
  }

  const title = values.get("og:title") ?? readTitle(document);
  const description = values.get("og:description") ??
    values.get("description");

  return compact({
    title,
    description,
    image: resolveUrl(values.get("og:image"), baseUrl),
    url: resolveUrl(values.get("og:url"), baseUrl),
    type: values.get("og:type"),
    siteName: values.get("og:site_name"),
  });
}

function stripIgnoredHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(
      /<script\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/script>/giu,
      "",
    )
    .replace(
      /<style\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/style>/giu,
      "",
    );
}

function parseAttributes(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  const pattern =
    /([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/gu;

  for (const match of tag.matchAll(pattern)) {
    const name = match[1].toLowerCase();
    if (name === "meta") continue;
    attributes.set(name, match[2] ?? match[3] ?? match[4] ?? "");
  }

  return attributes;
}

function readTitle(html: string): string | undefined {
  const match = /<title\b(?:"[^"]*"|'[^']*'|[^'">])*>([\s\S]*?)<\/title>/iu
    .exec(html);
  return match ? decodeHtml(match[1].trim(), false) : undefined;
}

/**
 * Decodes HTML character references in a single pass, following the WHATWG
 * character reference state. Attribute values use the legacy rule that leaves
 * a semicolon-less named reference untouched when followed by `=` or an
 * alphanumeric character.
 */
function decodeHtml(value: string, inAttribute: boolean): string {
  return value.replace(
    /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z][a-zA-Z0-9]*;?))/gu,
    (reference, hex, decimal, name, offset: number) => {
      if (hex !== undefined) return decodeCodePoint(parseInt(hex, 16));
      if (decimal !== undefined) return decodeCodePoint(parseInt(decimal, 10));
      return decodeNamedReference(
        name,
        value[offset + reference.length],
        inAttribute,
      ) ?? reference;
    },
  );
}

function decodeNamedReference(
  candidate: string,
  next: string | undefined,
  inAttribute: boolean,
): string | undefined {
  // The longest matching name wins; any trailing characters stay literal.
  for (
    let length = Math.min(candidate.length, MAX_REFERENCE_NAME_LENGTH);
    length > 0;
    length--
  ) {
    const name = candidate.slice(0, length);
    const characters = NAMED_CHARACTER_REFERENCES.get(name);
    if (characters === undefined) continue;

    const rest = candidate.slice(length);
    if (inAttribute && !name.endsWith(";")) {
      const following = rest === "" ? next : rest[0];
      if (following !== undefined && /[=a-zA-Z0-9]/u.test(following)) {
        return undefined;
      }
    }
    return characters + rest;
  }
  return undefined;
}

function decodeCodePoint(codePoint: number): string {
  if (
    codePoint === 0 || codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return "�";
  }
  return String.fromCodePoint(
    WINDOWS_1252_REPLACEMENTS.get(codePoint) ?? codePoint,
  );
}

const MAX_REFERENCE_NAME_LENGTH = Math.max(
  ...[...NAMED_CHARACTER_REFERENCES.keys()].map((name) => name.length),
);

/** C1 control code points that the HTML standard remaps to Windows-1252. */
const WINDOWS_1252_REPLACEMENTS: ReadonlyMap<number, number> = new Map([
  [0x80, 0x20ac],
  [0x82, 0x201a],
  [0x83, 0x0192],
  [0x84, 0x201e],
  [0x85, 0x2026],
  [0x86, 0x2020],
  [0x87, 0x2021],
  [0x88, 0x02c6],
  [0x89, 0x2030],
  [0x8a, 0x0160],
  [0x8b, 0x2039],
  [0x8c, 0x0152],
  [0x8e, 0x017d],
  [0x91, 0x2018],
  [0x92, 0x2019],
  [0x93, 0x201c],
  [0x94, 0x201d],
  [0x95, 0x2022],
  [0x96, 0x2013],
  [0x97, 0x2014],
  [0x98, 0x02dc],
  [0x99, 0x2122],
  [0x9a, 0x0161],
  [0x9b, 0x203a],
  [0x9c, 0x0153],
  [0x9e, 0x017e],
  [0x9f, 0x0178],
]);

function resolveUrl(
  value: string | undefined,
  baseUrl?: string | URL,
): string | undefined {
  if (value === undefined) return undefined;
  if (baseUrl === undefined) return value;

  try {
    return new URL(value, baseUrl).toString();
  } catch {
    return value;
  }
}

function compact(value: OpenGraphMetadata): OpenGraphMetadata {
  return Object.fromEntries(
    Object.entries(value).filter(([, item]) => item !== undefined),
  ) as OpenGraphMetadata;
}
