
/* =========================================================
   BSS1815 PRO-MAX DMP
   CENTRAL AI BACKEND
   FILE: netlify/functions/central-ai.js
   VERSION: 1.4.0
   ========================================================= */

"use strict";

const { timingSafeEqual } = require("node:crypto");

const PLATFORM = "BSS1815 PRO-MAX DMP";

const VERSION = "1.4.0";

const ROUTES = Object.freeze({
  openai: "openai-live",
  gemini: "gemini-live",
  professor: "professor"
});

const LANG = Object.freeze({
  ht: "Haitian Creole",
  fr: "French",
  en: "English",
  es: "Spanish"
});

const MODES = [
  "general",
  "assistant",
  "writer",
  "translator",
  "voice",
  "image",
  "analytics",
  "tutor"
];

const enabled = key =>
  process.env[key] === "true";

const own = (obj, key) =>
  Object.prototype.hasOwnProperty.call(obj, key);

/* =========================================================
   AUTOMATIC NETLIFY DOMAIN CONNECTION
   ========================================================= */

function siteOrigin() {

  const u = new URL(
    process.env.URL ||
    "https://bss1815promaxdmp.com"
  );

  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password
  ) {

    throw Error("INVALID_SITE_URL");

  }

  return u.origin;

}

/* =========================================================
   RESPONSE HEADERS
   ========================================================= */

function headers(event) {

  const origin =
    event.headers?.origin ||
    event.headers?.Origin ||
    "";

  const site = siteOrigin();

  const host = new URL(site).hostname;

  const alias = host.startsWith("www.")
    ? host.slice(4)
    : "www." + host;

  const allowed = new Set([

    site,

    "https://" + alias,

    ...String(process.env.AI_ALLOWED_ORIGINS || "")
      .split(",")
      .map(s => s.trim())
      .filter(Boolean)

  ]);

  const h = {

    "Content-Type":
      "application/json; charset=utf-8",

    "Cache-Control":
      "no-store",

    "X-Content-Type-Options":
      "nosniff",

    "Access-Control-Allow-Methods":
      "GET, POST, OPTIONS",

    "Access-Control-Allow-Headers":
      "Content-Type, Authorization",

    Vary: "Origin"

  };

  if (origin && allowed.has(origin)) {

    h["Access-Control-Allow-Origin"] = origin;

  }

  return {

    h,

    allowed: !origin || allowed.has(origin)

  };

}

/* =========================================================
   JSON RESPONSE
   ========================================================= */

function json(statusCode, data, h) {

  return {

    statusCode,

    headers: h,

    body: JSON.stringify(data)

  };

}

function fail(status, code, message, h) {

  return json(status, {

    success: false,

    platform: PLATFORM,

    version: VERSION,

    error: code,

    message

  }, h);

}

/* =========================================================
   PROJECT AND SCHOOL CONTEXT
   ========================================================= */

function context(data) {

  const project = String(
    data.project || "bss1815"
  ).trim().toLowerCase();

  if (!/^[a-z0-9-]{1,80}$/.test(project)) {

    throw Error("INVALID_PROJECT");

  }

  return {

    project,

    school: String(data.school || "")
      .trim()
      .slice(0, 120)

  };

}

/* =========================================================
   SECURE PROF AVATAR ACCESS
   ========================================================= */

function authorize(event, data) {

  const auth =
    event.headers?.authorization ||
    event.headers?.Authorization ||
    "";

  const secret =
    process.env.PROF_AVATAR_SERVER_TOKEN || "";

  if (

    typeof auth !== "string" ||

    !auth.startsWith("Bearer ") ||

    auth.length > 4096

  ) return false;

  if (secret) {

    const a = Buffer.from(secret);

    const b = Buffer.from(auth.slice(7));

    if (
      a.length === b.length &&
      timingSafeEqual(a, b)
    ) return true;

  }

  if (

    !enabled("PROF_AVATAR_PILOT_ENABLED") ||

    enabled("PROF_AVATAR_PAID_ENABLED")

  ) return false;

  return Boolean(

    require("../lib/prof-avatar-access.js")
      .verifyAccess(event, data)

  );

}

/* =========================================================
   NETWORK TIMEOUT
   ========================================================= */

async function timed(url, options, ms, read) {

  const c = new AbortController();

  const timer = setTimeout(
    () => c.abort(),
    ms
  );

  try {

    return await read(

      await fetch(url, {

        ...options,

        signal: c.signal,

        redirect: "error"

      })

    );

  } finally {

    clearTimeout(timer);

  }

}

/* =========================================================
   CENTRAL AI — OPENAI / GEMINI / PROFESSOR
   ========================================================= */

async function ask(data, h) {

  const message =
    data.message ??
    data.prompt ??
    data.question ??
    "";

  if (

    typeof message !== "string" ||

    !message.trim() ||

    message.trim().length > 12000

  ) {

    return fail(
      400,
      "INVALID_REQUEST",
      "Invalid AI question.",
      h
    );

  }

  const m = String(
    data.mode || data.tool || "assistant"
  ).trim().toLowerCase();

  const mode = MODES.includes(m)
    ? m
    : "assistant";

  const provider = String(

    data.provider ||

    data.engine ||

    (mode === "tutor" ? "professor" : "openai")

  ).trim().toLowerCase();

  if (!own(ROUTES, provider)) {

    return fail(
      400,
      "INVALID_PROVIDER",
      "Invalid provider.",
      h
    );

  }

  const l = String(
    data.language || data.lang || "ht"
  ).trim().toLowerCase().split("-")[0];

  const aliases = {

    kre: "ht",

    creole: "ht",

    fra: "fr",

    eng: "en",

    esp: "es"

  };

  const candidate = own(aliases, l)
    ? aliases[l]
    : l;

  const language = own(LANG, candidate)
    ? candidate
    : "ht";

  const { project, school } = context(data);

  const prompt = [

    `Platform: ${PLATFORM}`,

    `Project identifier: ${project}`,

    `Language: ${LANG[language]}`,

    `Mode: ${mode}`,

    school ? `School: ${school}` : "",

    "Respond in the requested language.",

    "Do not invent information or completed actions.",

    "Protect confidential information.",

    "USER REQUEST:",

    message.trim()

  ].filter(Boolean).join("\n");

  const start = Date.now();

  return timed(

    new URL(

      "/.netlify/functions/" + ROUTES[provider],

      siteOrigin()

    ).href,

    {

      method: "POST",

      headers: {

        "Content-Type": "application/json",

        Accept: "application/json"

      },

      body: JSON.stringify({

        message: prompt,

        language,

        lang: language,

        mode,

        project,

        school

      })

    },

    45000,

    async r => {

      if (!r.ok) {

        return fail(

          r.status === 429 ? 429 : 502,

          "AI_PROVIDER_HTTP_" + r.status,

          "AI provider request failed.",

          h

        );

      }

      let d;

      try {

        d = await r.json();

      } catch {

        return fail(

          502,

          "INVALID_BACKEND_RESPONSE",

          "Provider did not return JSON.",

          h

        );

      }

      if (d?.success === false) {

        return fail(

          502,

          "AI_PROVIDER_FAILED",

          "AI provider rejected the request.",

          h

        );

      }

      const answer = [

        d?.answer,

        d?.reply,

        d?.response,

        d?.content,

        d?.text,

        d?.message

      ].find(
        v => typeof v === "string" && v.trim()
      )?.trim();

      if (!answer) {

        return fail(

          502,

          "EMPTY_BACKEND_RESPONSE",

          "AI returned no answer.",

          h

        );

      }

      return json(200, {

        success: true,

        platform: PLATFORM,

        version: VERSION,

        provider,

        model: typeof d.model === "string"
          ? d.model
          : null,

        project,

        school,

        language,

        mode,

        answer,

        reply: answer,

        response: answer,

        content: answer,

        text: answer,

        speech: {

          text: answer,

          language

        },

        processingTime: Date.now() - start,

        createdAt: new Date().toISOString()

      }, h);

    }

  );

}

/* =========================================================
   MAXIMAX VOICE — EXISTING ELEVENLABS VOICE
   ========================================================= */

async function speak(data, h) {

  if (!enabled("PROF_AVATAR_VOICE_ENABLED")) {

    return fail(

      503,

      "VOICE_DISABLED",

      "Voice is not enabled.",

      h

    );

  }

  const {

    ELEVENLABS_API_KEY: key,

    ELEVENLABS_VOICE_ID: voice,

    ELEVENLABS_MODEL_ID: model

  } = process.env;

  if (!key || !voice || !model) {

    return fail(

      503,

      "VOICE_NOT_CONFIGURED",

      "Existing voice configuration required.",

      h

    );

  }

  if (

    typeof data.text !== "string" ||

    !data.text.trim() ||

    data.text.trim().length > 1500

  ) {

    return fail(

      400,

      "INVALID_SPEECH_TEXT",

      "Provide 1 to 1500 characters.",

      h

    );

  }

  return timed(

    "https://api.elevenlabs.io/v1/text-to-speech/" +

    encodeURIComponent(voice) +

    "?output_format=pcm_24000",

    {

      method: "POST",

      headers: {

        "xi-api-key": key,

        "Content-Type": "application/json"

      },

      body: JSON.stringify({

        text: data.text.trim(),

        model_id: model

      })

    },

    20000,

    async r => {

      if (!r.ok) {

        return fail(

          r.status === 429 ? 429 : 502,

          "VOICE_PROVIDER_ERROR",

          "Voice provider failed.",

          h

        );

      }

      const audio = Buffer.from(

        await r.arrayBuffer()

      );

      if (

        !audio.length ||

        audio.length % 2 ||

        audio.length > 2000000

      ) {

        return fail(

          502,

          "INVALID_VOICE_AUDIO",

          "Invalid or oversized audio.",

          h

        );

      }

      return json(200, {

        success: true,

        platform: PLATFORM,

        version: VERSION,

        action: "speak",

        audio: {

          encoding: "base64",

          format: "pcm_s16le",

          sampleRate: 24000,

          channels: 1,

          data: audio.toString("base64")

        }

      }, h);

    }

  );

}

/* =========================================================
   CENTRAL API — SINGLE HANDLER
   ========================================================= */

exports.handler = async function(event) {

  let h = {

    "Content-Type": "application/json; charset=utf-8",

    "Cache-Control": "no-store"

  };

  try {

    const result = headers(event);

    h = result.h;

    if (!result.allowed) {

      return fail(

        403,

        "ORIGIN_NOT_ALLOWED",

        "Origin not authorized.",

        h

      );

    }

    if (event.httpMethod === "OPTIONS") {

      return {

        statusCode: 204,

        headers: h,

        body: ""

      };

    }

    /* HEALTH CHECK — NO EXTERNAL AI CALL */

    if (event.httpMethod === "GET") {

      return json(200, {

        success: true,

        platform: PLATFORM,

        version: VERSION,

        status: "online",

        site: siteOrigin(),

        providers: Object.keys(ROUTES),

        avatar: {

          liveEnabled:

            enabled("PROF_AVATAR_LIVE_ENABLED"),

          voiceEnabled:

            enabled("PROF_AVATAR_VOICE_ENABLED"),

          pilotEnabled:

            enabled("PROF_AVATAR_PILOT_ENABLED"),

          paidEnabled:

            enabled("PROF_AVATAR_PAID_ENABLED")

        },

        providerConnections: "not_tested"

      }, h);

    }

    if (event.httpMethod !== "POST") {

      return fail(

        405,

        "METHOD_NOT_ALLOWED",

        "Use GET or POST.",

        {

          ...h,

          Allow: "GET, POST, OPTIONS"

        }

      );

    }

    const raw = event.isBase64Encoded

      ? Buffer.from(
          event.body || "",
          "base64"
        ).toString("utf8")

      : event.body || "";

    if (Buffer.byteLength(raw, "utf8") > 65536) {

      return fail(

        413,

        "INVALID_REQUEST",

        "Request too large.",

        h

      );

    }

    let data;

    try {

      data = JSON.parse(raw || "{}");

      if (

        !data ||

        typeof data !== "object" ||

        Array.isArray(data)

      ) throw Error();

    } catch {

      return fail(

        400,

        "INVALID_REQUEST",

        "Invalid request.",

        h

      );

    }

    /* SECURE PROF AVATAR CONNECTION */

    if (

      data.action === "avatar-session" ||

      data.action === "speak"

    ) {

      if (!authorize(event, data)) {

        return fail(

          401,

          "AVATAR_UNAUTHORIZED",

          "Authorized access required.",

          h

        );

      }

      /* MAXIMAX VOICE */

      if (data.action === "speak") {

        return await speak(data, h);

      }

      /* EXISTING PROF AVATAR */

      if (!enabled("PROF_AVATAR_LIVE_ENABLED")) {

        return fail(

          503,

          "AVATAR_DISABLED",

          "Avatar is not enabled.",

          h

        );

      }

      const ctx = context(data);

      const session = await require(

        "../lib/prof-avatar-session.js"

      ).createSession(ctx);

      return json(200, {

        success: true,

        platform: PLATFORM,

        version: VERSION,

        action: "avatar-session",

        ...ctx,

        session

      }, h);

    }

    /* CENTRAL AI QUESTION */

    if (

      data.action != null &&

      data.action !== "ask"

    ) {

      return fail(

        400,

        "INVALID_REQUEST",

        "Invalid action.",

        h

      );

    }

    return await ask(data, h);

  } catch (e) {

    if (e.message === "INVALID_PROJECT") {

      return fail(

        400,

        "INVALID_PROJECT",

        "Invalid project.",

        h

      );

    }

    if (e.message === "INVALID_SITE_URL") {

      return fail(

        503,

        "INVALID_SITE_URL",

        "Invalid site configuration.",

        h

      );

    }

    if (e.code === "MODULE_NOT_FOUND") {

      return fail(

        503,

        "AVATAR_MODULE_MISSING",

        "Avatar module unavailable.",

        h

      );

    }

    const status = e.name === "AbortError"

      ? 504

      : [429, 502, 503, 504].includes(e.status)

        ? e.status

        : 502;

    const codes = [

      "AVATAR_DISABLED",

      "INVALID_AVATAR_CONFIGURATION",

      "AVATAR_NOT_CONFIGURED",

      "AVATAR_PROVIDER_ERROR",

      "INVALID_AVATAR_SESSION",

      "AVATAR_TIMEOUT",

      "AVATAR_UNAVAILABLE"

    ];

    return fail(

      status,

      status === 504

        ? "AI_TIMEOUT"

        : codes.includes(e.message)

          ? e.message

          : "SERVICE_UNAVAILABLE",

      "Request could not be completed.",

      h

    );

  }

};

/* =========================================================
   END — CENTRAL AI BACKEND V1.4.0
   BSS1815 PRO-MAX DMP
   DEVAN DEVAN NÈT
   ========================================================= */
