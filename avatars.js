(function () {
  var MAX_EDGE = 160;
  var MAX_CHARS = 36000;
  var JPEG_PREFIX = "data:image/jpeg;base64,";

  function canonicalAvatar(value) {
    if (value == null || value === "") return null;
    if (typeof value !== "string") return null;
    if (value.length > MAX_CHARS) return null;
    if (value.indexOf(JPEG_PREFIX) !== 0) return null;
    var payload = value.slice(JPEG_PREFIX.length);
    if (!payload || payload.length % 4 !== 0) return null;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
    return value;
  }

  function canonicalAvatars(input) {
    var out = [null, null, null, null];
    if (!Array.isArray(input)) return out;
    for (var i = 0; i < 4; i += 1) out[i] = canonicalAvatar(input[i]);
    return out;
  }

  function hasAvatar(list) {
    return Array.isArray(list) && list.some(function (item) {
      return Boolean(canonicalAvatar(item));
    });
  }

  function drawSquare(source, edge) {
    var canvas = document.createElement("canvas");
    canvas.width = edge;
    canvas.height = edge;
    var ctx = canvas.getContext("2d");
    var width = source.videoWidth || source.naturalWidth || source.width || 0;
    var height = source.videoHeight || source.naturalHeight || source.height || 0;
    if (!width || !height) return null;
    var side = Math.min(width, height);
    var sx = (width - side) / 2;
    var sy = (height - side) / 2;
    ctx.fillStyle = "#fffaf3";
    ctx.fillRect(0, 0, edge, edge);
    ctx.drawImage(source, sx, sy, side, side, 0, 0, edge, edge);
    return canvas;
  }

  function encode(canvas) {
    if (!canvas) return null;
    var quality = 0.74;
    var data = canvas.toDataURL("image/jpeg", quality);
    while (data.length > MAX_CHARS && quality > 0.42) {
      quality -= 0.08;
      data = canvas.toDataURL("image/jpeg", quality);
    }
    if (data.length > MAX_CHARS) {
      var smaller = document.createElement("canvas");
      smaller.width = 112;
      smaller.height = 112;
      smaller.getContext("2d").drawImage(canvas, 0, 0, 112, 112);
      data = smaller.toDataURL("image/jpeg", 0.6);
    }
    return canonicalAvatar(data);
  }

  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("image"));
      };
      img.src = url;
    });
  }

  function compressFile(file) {
    if (!file) return Promise.resolve(null);
    return loadImage(file).then(function (img) {
      return encode(drawSquare(img, MAX_EDGE));
    });
  }

  function compressVideo(video) {
    return encode(drawSquare(video, MAX_EDGE));
  }

  var root = typeof window === "undefined" ? globalThis : window;
  root.gwmjAvatars = {
    MAX_CHARS: MAX_CHARS,
    canonicalAvatar: canonicalAvatar,
    canonicalAvatars: canonicalAvatars,
    hasAvatar: hasAvatar,
    compressFile: compressFile,
    compressVideo: compressVideo,
  };
})();
