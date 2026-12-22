/* Read title, artist, album, and cover art from local audio files. */
(function (global) {
  const TEXT = {
    0: "iso-8859-1",
    1: "utf-16",
    2: "utf-16be",
    3: "utf-8",
  };

  function decodeText(bytes, encoding) {
    if (!bytes || !bytes.length) return "";
    const label = TEXT[encoding] || "iso-8859-1";
    try {
      if (encoding === 1) {
        if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
          return new TextDecoder("utf-16be").decode(bytes.subarray(2)).replace(/\0+$/g, "").trim();
        }
        if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
          return new TextDecoder("utf-16le").decode(bytes.subarray(2)).replace(/\0+$/g, "").trim();
        }
        return new TextDecoder("utf-16le").decode(bytes).replace(/\0+$/g, "").trim();
      }
      return new TextDecoder(label).decode(bytes).replace(/\0+$/g, "").trim();
    } catch (err) {
      return "";
    }
  }

  function syncsafe(bytes, offset) {
    return (
      ((bytes[offset] & 0x7f) << 21) |
      ((bytes[offset + 1] & 0x7f) << 14) |
      ((bytes[offset + 2] & 0x7f) << 7) |
      (bytes[offset + 3] & 0x7f)
    );
  }

  function u32(bytes, offset) {
    return (
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0
    );
  }

  function u24(bytes, offset) {
    return (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
  }

  function deunsync(bytes) {
    const out = [];
    for (let i = 0; i < bytes.length; i++) {
      out.push(bytes[i]);
      if (bytes[i] === 0xff && bytes[i + 1] === 0x00) i++;
    }
    return new Uint8Array(out);
  }

  function splitTerminated(bytes, encoding, start) {
    if (encoding === 1 || encoding === 2) {
      for (let i = start; i + 1 < bytes.length; i += 2) {
        if (bytes[i] === 0 && bytes[i + 1] === 0) {
          return { text: bytes.subarray(start, i), next: i + 2 };
        }
      }
      return { text: bytes.subarray(start), next: bytes.length };
    }
    const end = bytes.indexOf(0, start);
    if (end === -1) return { text: bytes.subarray(start), next: bytes.length };
    return { text: bytes.subarray(start, end), next: end + 1 };
  }

  function parseId3(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 10) return null;
    if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return null;

    const version = bytes[3];
    const flags = bytes[5];
    const tagSize = syncsafe(bytes, 6);
    let body = bytes.subarray(10, Math.min(bytes.length, 10 + tagSize));
    if (flags & 0x80) body = deunsync(body);

    let offset = 0;
    if (flags & 0x40 && body.length >= 4) {
      const extSize = version === 4 ? syncsafe(body, 0) : u32(body, 0);
      offset = version === 4 ? extSize : extSize + 4;
      if (offset < 0 || offset > body.length) offset = 0;
    }

    const tags = { title: "", artist: "", album: "", art: null };
    const idLen = version === 2 ? 3 : 4;
    const headerLen = version === 2 ? 6 : 10;

    while (offset + headerLen <= body.length) {
      let id;
      let size;
      let frameFlags = 0;
      if (version === 2) {
        id = String.fromCharCode(body[offset], body[offset + 1], body[offset + 2]);
        size = u24(body, offset + 3);
      } else {
        id = String.fromCharCode(
          body[offset],
          body[offset + 1],
          body[offset + 2],
          body[offset + 3]
        );
        size = version === 4 ? syncsafe(body, offset + 4) : u32(body, offset + 4);
        frameFlags = (body[offset + 8] << 8) | body[offset + 9];
      }
      if (!id.trim() || size <= 0) break;
      const dataStart = offset + headerLen;
      const dataEnd = dataStart + size;
      if (dataEnd > body.length) break;

      let data = body.subarray(dataStart, dataEnd);
      const compressed =
        version === 4 ? frameFlags & 0x0008 : version === 3 ? frameFlags & 0x0080 : false;
      const encrypted =
        version === 4 ? frameFlags & 0x0004 : version === 3 ? frameFlags & 0x0040 : false;
      if (!compressed && !encrypted) {
        if (version === 4 && frameFlags & 0x0002) data = deunsync(data);
        if (version === 4 && frameFlags & 0x0001 && data.length > 4) data = data.subarray(4);
        readFrame(tags, id, data);
      }
      offset = dataEnd;
    }
    return tags;
  }

  function readFrame(tags, id, data) {
    if (!data.length) return;
    if (id === "TIT2" || id === "TT2") tags.title = tags.title || decodeText(data.subarray(1), data[0]);
    else if (id === "TPE1" || id === "TP1") tags.artist = tags.artist || decodeText(data.subarray(1), data[0]);
    else if (id === "TALB" || id === "TAL") tags.album = tags.album || decodeText(data.subarray(1), data[0]);
    else if ((id === "APIC" || id === "PIC") && !tags.art) tags.art = parseApic(id, data);
  }

  function parseApic(id, data) {
    try {
      const encoding = data[0];
      let mime = "image/jpeg";
      let cursor = 1;
      if (id === "PIC") {
        const format = String.fromCharCode(data[1], data[2], data[3]).toUpperCase();
        mime = format === "PNG" ? "image/png" : "image/jpeg";
        cursor = 4;
      } else {
        const mimeEnd = data.indexOf(0, 1);
        if (mimeEnd === -1) return null;
        mime = decodeText(data.subarray(1, mimeEnd), 0) || "image/jpeg";
        cursor = mimeEnd + 1;
      }
      if (cursor >= data.length) return null;
      cursor += 1; // picture type
      const desc = splitTerminated(data, encoding, cursor);
      const image = data.subarray(desc.next);
      if (!image.length) return null;
      if (mime === "image/jpg") mime = "image/jpeg";
      return new Blob([image], { type: mime });
    } catch (err) {
      return null;
    }
  }

  function parseId3v1(buffer) {
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 128) return null;
    const tag = bytes.subarray(bytes.length - 128);
    if (tag[0] !== 0x54 || tag[1] !== 0x41 || tag[2] !== 0x47) return null;
    const latin = (slice) => decodeText(slice, 0);
    return {
      title: latin(tag.subarray(3, 33)),
      artist: latin(tag.subarray(33, 63)),
      album: latin(tag.subarray(63, 93)),
      art: null,
    };
  }

  function readBoxHeader(view, offset, limit) {
    if (offset + 8 > limit) return null;
    let size = view.getUint32(offset);
    const type = String.fromCharCode(
      view.getUint8(offset + 4),
      view.getUint8(offset + 5),
      view.getUint8(offset + 6),
      view.getUint8(offset + 7)
    );
    let header = 8;
    if (size === 1) {
      if (offset + 16 > limit) return null;
      const high = view.getUint32(offset + 8);
      const low = view.getUint32(offset + 12);
      size = high * 2 ** 32 + low;
      header = 16;
    } else if (size === 0) {
      size = limit - offset;
    }
    if (size < header) return null;
    return { type, size, header, start: offset, content: offset + header, end: offset + size };
  }

  function findBoxes(view, start, end, wanted) {
    const found = [];
    let offset = start;
    while (offset + 8 <= end) {
      const box = readBoxHeader(view, offset, end);
      if (!box || box.end > end) break;
      if (!wanted || wanted.indexOf(box.type) !== -1) found.push(box);
      offset = box.end;
    }
    return found;
  }

  function parseMp4Tags(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const tags = { title: "", artist: "", album: "", art: null };
    const top = findBoxes(view, 0, bytes.length, ["moov"]);
    if (!top.length) return tags;
    const moov = top[0];

    function walk(start, end) {
      const boxes = findBoxes(view, start, end, null);
      for (const box of boxes) {
        if (box.type === "udta" || box.type === "ilst") walk(box.content, box.end);
        else if (box.type === "meta") walk(box.content + 4, box.end);
        else if (box.type === "----") continue;
        else if (box.content < box.end) readIlstItem(box, view, bytes, tags);
      }
    }

    walk(moov.content, moov.end);
    return tags;
  }

  function readIlstItem(box, view, bytes, tags) {
    const name = box.type;
    const children = findBoxes(view, box.content, box.end, ["data"]);
    if (!children.length) return;
    const data = children[0];
    if (data.content + 8 > data.end) return;
    const kind = view.getUint32(data.content) & 0xff;
    const payload = bytes.subarray(data.content + 8, data.end);
    if (name === "©nam") tags.title = tags.title || decodeText(payload, 3);
    else if (name === "©ART" || name === "aART") tags.artist = tags.artist || decodeText(payload, 3);
    else if (name === "©alb") tags.album = tags.album || decodeText(payload, 3);
    else if (name === "covr" && !tags.art && payload.length) {
      const mime = kind === 14 ? "image/png" : "image/jpeg";
      tags.art = new Blob([payload], { type: mime });
    }
  }

  async function findMoov(file) {
    let offset = 0;
    while (offset + 8 <= file.size) {
      const headerBuf = await file.slice(offset, Math.min(file.size, offset + 16)).arrayBuffer();
      if (headerBuf.byteLength < 8) break;
      const view = new DataView(headerBuf);
      let size = view.getUint32(0);
      const type = String.fromCharCode(
        view.getUint8(4),
        view.getUint8(5),
        view.getUint8(6),
        view.getUint8(7)
      );
      let header = 8;
      if (size === 1) {
        if (headerBuf.byteLength < 16) break;
        size = view.getUint32(8) * 2 ** 32 + view.getUint32(12);
        header = 16;
      } else if (size === 0) {
        size = file.size - offset;
      }
      if (size < header) break;
      if (type === "moov") {
        return file.slice(offset, offset + size).arrayBuffer();
      }
      offset += size;
    }
    return null;
  }

  function titleFromName(name) {
    return String(name || "Unknown track")
      .replace(/\.[^.]+$/, "")
      .replace(/[_]+/g, " ")
      .trim();
  }

  async function readTags(file) {
    const result = {
      title: "",
      artist: "",
      album: "",
      art: null,
    };
    try {
      const head = await file.slice(0, Math.min(file.size, 16)).arrayBuffer();
      const headBytes = new Uint8Array(head);
      const isId3 = headBytes[0] === 0x49 && headBytes[1] === 0x44 && headBytes[2] === 0x33;
      if (isId3) {
        const sizeBytes = await file.slice(0, 10).arrayBuffer();
        const tagSize = syncsafe(new Uint8Array(sizeBytes), 6);
        const id3Buf = await file.slice(0, Math.min(file.size, 10 + tagSize + 10)).arrayBuffer();
        const parsed = parseId3(id3Buf);
        if (parsed) Object.assign(result, parsed);
      }

      const lower = (file.name || "").toLowerCase();
      const looksMp4 =
        /\.(m4a|m4b|mp4|aac)$/.test(lower) ||
        (file.type || "").indexOf("mp4") !== -1 ||
        (file.type || "").indexOf("aac") !== -1;
      if (looksMp4 && (!result.title || !result.artist || !result.art)) {
        const moov = await findMoov(file);
        if (moov) {
          const mp4 = parseMp4Tags(moov);
          result.title = result.title || mp4.title;
          result.artist = result.artist || mp4.artist;
          result.album = result.album || mp4.album;
          result.art = result.art || mp4.art;
        }
      }

      if (!result.title || !result.artist || !result.album) {
        const tail = await file.slice(Math.max(0, file.size - 128), file.size).arrayBuffer();
        const v1 = parseId3v1(tail);
        if (v1) {
          result.title = result.title || v1.title;
          result.artist = result.artist || v1.artist;
          result.album = result.album || v1.album;
        }
      }
    } catch (err) {
      // Filename fallback below is enough if tags cannot be read.
    }
    if (!result.title) result.title = titleFromName(file.name);
    return result;
  }

  global.TrackTags = { readTags, titleFromName };
})(window);
