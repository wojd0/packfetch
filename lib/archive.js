import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function safeJoin(root, entryName) {
  const normalized = entryName.replace(/\\/g, "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`Unsafe archive entry: ${entryName}`);
  }
  const target = path.resolve(root, normalized);
  const relative = path.relative(root, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`Unsafe archive entry: ${entryName}`);
  }
  return target;
}

function writeEntry(root, name, data, mode) {
  const target = safeJoin(root, name);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, data);
  if (process.platform !== "win32" && mode) chmodSync(target, mode & 0o777);
}

function readString(buffer, start, length) {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function readOctal(buffer, start, length) {
  const text = readString(buffer, start, length).trim();
  return text ? parseInt(text, 8) : 0;
}

function parsePax(data) {
  const records = {};
  let offset = 0;
  while (offset < data.length) {
    const space = data.indexOf(0x20, offset);
    if (space === -1) break;
    const length = parseInt(data.subarray(offset, space).toString("utf8"), 10);
    if (!length) break;
    const record = data.subarray(space + 1, offset + length - 1).toString("utf8");
    const equals = record.indexOf("=");
    if (equals !== -1) records[record.slice(0, equals)] = record.slice(equals + 1);
    offset += length;
  }
  return records;
}

export function extractTar(buffer, root) {
  let offset = 0;
  let longName;
  let paxPath;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0x30);
    const prefix = readString(header, 345, 155);
    const baseName = readString(header, 0, 100);
    const name = paxPath ?? longName ?? (prefix ? `${prefix}/${baseName}` : baseName);
    const mode = readOctal(header, 100, 8);
    const dataStart = offset + 512;
    const data = buffer.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;

    if (type === "L") {
      longName = readString(data, 0, data.length);
      continue;
    }
    if (type === "x") {
      paxPath = parsePax(data).path;
      continue;
    }
    if (type === "g") continue;
    longName = undefined;
    paxPath = undefined;

    if (type === "0" || type === "7") {
      writeEntry(root, name, data, mode);
    } else if (type === "5") {
      mkdirSync(safeJoin(root, name), { recursive: true });
    }
  }
}

export function extractZip(buffer, root) {
  const minEocd = 22;
  let eocd = -1;
  for (let index = buffer.length - minEocd; index >= Math.max(0, buffer.length - minEocd - 0xffff); index--) {
    if (buffer.readUInt32LE(index) === 0x06054b50) {
      eocd = index;
      break;
    }
  }
  if (eocd === -1) throw new Error("Invalid zip archive: end of central directory not found");
  const entryCount = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);

  for (let index = 0; index < entryCount; index++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error("Invalid zip archive: bad central directory");
    const madeBy = buffer.readUInt16LE(offset + 4) >> 8;
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const externalAttributes = buffer.readUInt32LE(offset + 38);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString("utf8");
    offset += 46 + nameLength + extraLength + commentLength;

    if (name.endsWith("/")) {
      mkdirSync(safeJoin(root, name), { recursive: true });
      continue;
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error("Invalid zip archive: bad local header");
    const localNameLength = buffer.readUInt16LE(localOffset + 26);
    const localExtraLength = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = compressed;
    else if (method === 8) data = zlib.inflateRawSync(compressed);
    else throw new Error(`Unsupported zip compression method ${method} for ${name}`);
    const mode = madeBy === 3 ? (externalAttributes >>> 16) & 0o777 : 0;
    writeEntry(root, name, data, mode || 0o644);
  }
}

export function extractArchive(buffer, fileName, root) {
  if (fileName.endsWith(".tar.gz") || fileName.endsWith(".tgz")) return extractTar(zlib.gunzipSync(buffer), root);
  if (fileName.endsWith(".zip")) return extractZip(buffer, root);
  throw new Error(`Unsupported archive format: ${fileName}`);
}
