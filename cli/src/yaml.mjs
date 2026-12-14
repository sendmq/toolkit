/**
 * Zero-dependency YAML subset parser tailored for sendmq.yaml declarative configs.
 * Supports nested mappings, sequences, quoted/unquoted scalars, inline JSON arrays/objects,
 * booleans, numbers, null, and comments.
 */

function stripComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle && line[i - 1] !== "\\") {
      inDouble = !inDouble;
    } else if (ch === "#" && !inSingle && !inDouble) {
      if (i === 0 || /\s/.test(line[i - 1])) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function parseScalar(raw) {
  const val = raw.trim();
  if (val === "" || val === "null" || val === "~") return null;
  if (val === "true") return true;
  if (val === "false") return false;
  if (/^-?\d+$/.test(val)) return Number.parseInt(val, 10);
  if (/^-?\d+\.\d+$/.test(val)) return Number.parseFloat(val);
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("[") && val.endsWith("]")) ||
    (val.startsWith("{") && val.endsWith("}"))
  ) {
    try {
      return JSON.parse(val);
    } catch {
      if (val.startsWith("[") && val.endsWith("]")) {
        const inner = val.slice(1, -1).trim();
        if (!inner) return [];
        return inner.split(",").map((part) => parseScalar(part));
      }
      return val;
    }
  }
  if (val.startsWith("'") && val.endsWith("'")) {
    return val.slice(1, -1).replace(/''/g, "'");
  }
  return val;
}

function splitKeyValue(text) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle && text[i - 1] !== "\\") inDouble = !inDouble;
    else if (ch === ":" && !inSingle && !inDouble) {
      if (i === text.length - 1 || /\s/.test(text[i + 1])) {
        const key = text.slice(0, i).trim().replace(/^["']|["']$/g, "");
        const rest = text.slice(i + 1).trim();
        return { key, rest };
      }
    }
  }
  return null;
}

function tokenize(source) {
  const rawLines = source.replace(/\r\n/g, "\n").split("\n");
  const lines = [];
  for (let idx = 0; idx < rawLines.length; idx++) {
    const cleaned = stripComment(rawLines[idx]).replace(/\s+$/, "");
    if (!cleaned.trim()) continue;
    const match = cleaned.match(/^(\s*)(.*)$/);
    const indent = match[1].length;
    if (match[1].includes("\t")) {
      throw new Error(`YAML syntax error on line ${idx + 1}: tabs are not allowed for indentation`);
    }
    lines.push({ lineNo: idx + 1, indent, text: match[2] });
  }
  return lines;
}

function parseBlock(lines, state, minIndent) {
  if (state.i >= lines.length) return null;
  const first = lines[state.i];
  if (first.indent < minIndent) return null;
  if (first.text === "-" || first.text.startsWith("- ")) {
    return parseSequence(lines, state, first.indent);
  }
  return parseMapping(lines, state, first.indent);
}

function addMappingEntry(obj, { key, rest }, line, lines, state, indent) {
  if (Object.hasOwn(obj, key)) {
    throw new Error(`YAML syntax error on line ${line.lineNo}: duplicate key "${key}"`);
  }

  let value = null;
  if (rest !== "") {
    value = parseScalar(rest);
  } else {
    const next = lines[state.i];
    if (next && (next.indent > indent ||
      (next.indent === indent && (next.text === "-" || next.text.startsWith("- "))))) {
      value = parseBlock(lines, state, indent);
    }
  }
  Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
}

function parseSequence(lines, state, seqIndent) {
  const items = [];
  while (state.i < lines.length) {
    const line = lines[state.i];
    if (line.indent < seqIndent) break;
    if (line.indent > seqIndent) {
      throw new Error(`YAML syntax error on line ${line.lineNo}: unexpected indentation`);
    }
    if (!(line.text === "-" || line.text.startsWith("- "))) break;

    const afterDash = line.text === "-" ? "" : line.text.slice(2).trim();
    state.i++;

    if (!afterDash) {
      if (state.i < lines.length && lines[state.i].indent > seqIndent) {
        items.push(parseBlock(lines, state, seqIndent + 1));
      } else {
        items.push(null);
      }
      continue;
    }

    const kv = splitKeyValue(afterDash);
    if (kv) {
      const obj = {};
      const itemIndent = seqIndent + 2;
      addMappingEntry(obj, kv, line, lines, state, itemIndent);

      while (state.i < lines.length && lines[state.i].indent >= itemIndent) {
        const nextLine = lines[state.i];
        if (nextLine.indent > itemIndent) {
          throw new Error(`YAML syntax error on line ${nextLine.lineNo}: unexpected indentation`);
        }
        const nextKv = splitKeyValue(nextLine.text);
        if (!nextKv) {
          throw new Error(`YAML syntax error on line ${nextLine.lineNo}: expected key: value`);
        }
        state.i++;
        addMappingEntry(obj, nextKv, nextLine, lines, state, itemIndent);
      }
      items.push(obj);
    } else {
      items.push(parseScalar(afterDash));
    }
  }
  return items;
}

function parseMapping(lines, state, mapIndent) {
  const obj = {};
  while (state.i < lines.length) {
    const line = lines[state.i];
    if (line.indent < mapIndent) break;
    if (line.indent > mapIndent) {
      throw new Error(`YAML syntax error on line ${line.lineNo}: unexpected indentation`);
    }
    const kv = splitKeyValue(line.text);
    if (!kv) {
      throw new Error(`YAML syntax error on line ${line.lineNo}: expected key: value`);
    }
    state.i++;
    addMappingEntry(obj, kv, line, lines, state, mapIndent);
  }
  return obj;
}

export function parseYAML(source) {
  const trimmed = source.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return JSON.parse(trimmed);
  }
  const lines = tokenize(source);
  if (lines.length === 0) return {};
  const state = { i: 0 };
  const result = parseBlock(lines, state, 0);
  if (state.i < lines.length) {
    throw new Error(`YAML syntax error on line ${lines[state.i].lineNo}: trailing content`);
  }
  return result;
}
