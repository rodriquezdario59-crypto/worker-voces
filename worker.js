function encodeMsgPack(val) {
  const chunks = [];
  const enc = new TextEncoder();

  function writeU8(v) {
    chunks.push(new Uint8Array([v & 0xff]));
  }
  function writeU16(v) {
    chunks.push(new Uint8Array([(v >>> 8) & 0xff, v & 0xff]));
  }
  function writeU32(v) {
    chunks.push(new Uint8Array([
      (v >>> 24) & 0xff,
      (v >>> 16) & 0xff,
      (v >>> 8) & 0xff,
      v & 0xff
    ]));
  }

  function pack(v) {
    if (v === null || v === undefined) {
      writeU8(0xc0);
    } else if (typeof v === "boolean") {
      writeU8(v ? 0xc3 : 0xc2);
    } else if (typeof v === "number") {
      if (Number.isInteger(v) && v >= 0) {
        if (v <= 0x7f) writeU8(v);
        else if (v <= 0xff) { writeU8(0xcc); writeU8(v); }
        else if (v <= 0xffff) { writeU8(0xcd); writeU16(v); }
        else { writeU8(0xce); writeU32(v); }
      } else {
        writeU8(0xcb);
        const buf = new ArrayBuffer(8);
        new DataView(buf).setFloat64(0, v);
        chunks.push(new Uint8Array(buf));
      }
    } else if (typeof v === "string") {
      const bytes = enc.encode(v);
      const len = bytes.length;
      if (len <= 31) writeU8(0xa0 | len);
      else if (len <= 0xff) { writeU8(0xd9); writeU8(len); }
      else if (len <= 0xffff) { writeU8(0xda); writeU16(len); }
      else { writeU8(0xdb); writeU32(len); }
      chunks.push(bytes);
    } else if (v instanceof Uint8Array) {
      const len = v.length;
      if (len <= 0xff) { writeU8(0xc4); writeU8(len); }
      else if (len <= 0xffff) { writeU8(0xc5); writeU16(len); }
      else { writeU8(0xc6); writeU32(len); }
      chunks.push(v);
    } else if (Array.isArray(v)) {
      const len = v.length;
      if (len <= 15) writeU8(0x90 | len);
      else if (len <= 0xffff) { writeU8(0xdc); writeU16(len); }
      else { writeU8(0xdd); writeU32(len); }
      for (const item of v) pack(item);
    } else if (typeof v === "object") {
      const entries = Object.entries(v).filter(([, val]) => val !== undefined);
      const len = entries.length;
      if (len <= 15) writeU8(0x80 | len);
      else if (len <= 0xffff) { writeU8(0xde); writeU16(len); }
      else { writeU8(0xdf); writeU32(len); }
      for (const [k, val] of entries) {
        pack(k);
        pack(val);
      }
    }
  }

  pack(val);
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export default {
  async fetch(request, env) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    const url = new URL(request.url);

    // RUTA 1: CLONACIÓN REAL CON FISH AUDIO (MESSAGEPACK + SPEECH-1.6)
    if (url.pathname === "/clone" && request.method === "POST") {
      const FISH_API_KEY = "sk-fish-3osE8xqol6sRunahoSBcwYQUSbbmLriaxA06wcdB6p012p2Fs";

      if (!FISH_API_KEY || FISH_API_KEY.includes("PEGA_AQUI")) {
        return new Response("Falta colocar tu API Key real de Fish Audio en el Worker.", {
          status: 400,
          headers: corsHeaders
        });
      }

      try {
        const incomingForm = await request.formData();
        const text = (incomingForm.get("text") || "").toString().trim();
        const refText = (incomingForm.get("refText") || "").toString().trim();
        const audioFile = incomingForm.get("audio");

        if (!text || !audioFile) {
          return new Response("Falta el texto o el audio de muestra.", {
            status: 400,
            headers: corsHeaders
          });
        }

        const audioBytes = new Uint8Array(await audioFile.arrayBuffer());
        if (audioBytes.length < 1000) {
          return new Response("El archivo de audio está vacío o es demasiado corto.", {
            status: 400,
            headers: corsHeaders
          });
        }

        const payload = {
          text: text,
          format: "mp3",
          mp3_bitrate: 128,
          normalize: true,
          latency: "normal",
          references: [
            {
              audio: audioBytes,
              text: refText
            }
          ]
        };

        const packedBody = encodeMsgPack(payload);
        const fishEndpoint = "https://" + "api.fish.audio/v1/tts";

        const fishResp = await fetch(fishEndpoint, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${FISH_API_KEY}`,
            "Content-Type": "application/msgpack",
            "model": "speech-1.6"
          },
          body: packedBody
        });

        if (!fishResp.ok) {
          const errDetail = await fishResp.text();
          return new Response("Error Fish Audio (" + fishResp.status + "): " + errDetail, {
            status: fishResp.status,
            headers: corsHeaders
          });
        }

        const audioBuffer = await fishResp.arrayBuffer();
        return new Response(audioBuffer, {
          headers: {
            ...corsHeaders,
            "Content-Type": "audio/mpeg"
          }
        });
      } catch (err) {
        return new Response("Error interno al clonar: " + err.message, {
          status: 500,
          headers: corsHeaders
        });
      }
    }

    // RUTA 2: VOCES NEURONALES EN ESPAÑOL CON DEEPGRAM AURA-2 (GET)
    const text = url.searchParams.get("text") || "Hola, prueba de voz neuronal en español funcionando perfectamente.";
    const voice = (url.searchParams.get("voice") || "alvaro").toLowerCase();

    let speaker = "alvaro";
    if (/celeste|colombia|salome|camila|andrea/i.test(voice)) speaker = "celeste";
    else if (/estrella|mexico|dalia|paloma|sabina/i.test(voice)) speaker = "estrella";
    else if (/carina|elvira|helena|laura|nuria/i.test(voice)) speaker = "carina";
    else if (/diana|elena|valeria|isabella|lucia/i.test(voice)) speaker = "diana";
    else if (/selena|sofia|ximena|abril|catalina|mujer|female/i.test(voice)) speaker = "selena";
    else if (/nestor|jorge|pablo|carlos/i.test(voice)) speaker = "nestor";
    else if (/javier|diego|mateo|sebastian/i.test(voice)) speaker = "javier";
    else if (/aquila|luis|miguel|alejandro/i.test(voice)) speaker = "aquila";
    else if (/sirio|gonzalo|tomas|fernando/i.test(voice)) speaker = "sirio";

    try {
      const audioStream = await env.AI.run("@cf/deepgram/aura-2-es", {
        text,
        speaker
      });

      return new Response(audioStream, {
        headers: {
          ...corsHeaders,
          "Content-Type": "audio/mpeg"
        }
      });
    } catch (err) {
      return new Response("Detalle del fallo: " + err.message, {
        status: 500,
        headers: corsHeaders
      });
    }
  }
};
