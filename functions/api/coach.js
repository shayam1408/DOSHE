/**
 * Cloudflare Pages Function: POST /api/coach
 * Calls Google Gemini REST API when GEMINI_API_KEY (or x-gemini-api-key header) is present,
 * otherwise runs a fast deterministic offline Study Coach engine matching the DOSHE v1 contract.
 */

const VALID_MODES = new Set(['pack', 'study_pack', 'summary', 'quiz', 'flashcards', 'plan']);
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'into', 'your', 'about',
  'what', 'when', 'where', 'which', 'while', 'have', 'has', 'had', 'were', 'was',
  'are', 'been', 'being', 'will', 'would', 'could', 'should', 'can', 'may',
  'not', 'but', 'also', 'than', 'then', 'them', 'they', 'their', 'there', 'these'
]);

function formatTimestamp(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

function truncateText(text, max = 140) {
  const str = String(text || '');
  if (str.length <= max) return str;
  const cut = str.slice(0, max - 1);
  const sp = cut.lastIndexOf(' ');
  return `${sp > 40 ? cut.slice(0, sp) : cut}…`;
}

function runOfflineFallback({ mode, videoId, videoTitle, notes, transcript, intention }) {
  const t0 = performance.now();
  const normalizedMode = mode === 'pack' ? 'study_pack' : mode;
  const rawLines = [];

  for (const n of notes || []) {
    if (n && String(n.note_text || '').trim()) {
      rawLines.push({
        sec: Math.max(0, Math.floor(Number(n.timestamp_sec) || 0)),
        text: String(n.note_text).replace(/[`*_#>-]/g, ' ').replace(/\s+/g, ' ').trim()
      });
    }
  }
  if (rawLines.length < 4 && transcript) {
    String(transcript)
      .split(/\r?\n+|(?<=[.!?])\s+(?=[A-Z0-9])/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 12)
      .slice(0, 12)
      .forEach((line, idx) => rawLines.push({ sec: idx * 30, text: line }));
  }

  const concepts = rawLines.map((item, idx) => {
    const def = item.text.match(/^([^:=->]{2,42})\s*(?::|->|=|\s-\s)\s+(.{6,})$/);
    if (def) {
      return {
        term: def[1].trim(),
        context: def[2].trim(),
        timestamp_sec: item.sec,
        timestamp_label: formatTimestamp(item.sec)
      };
    }
    const words = item.text
      .replace(/[^A-Za-z0-9\s-]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4 && !STOP_WORDS.has(w.toLowerCase()));
    const term = words[0] ? words[0].charAt(0).toUpperCase() + words[0].slice(1) : `Concept ${idx + 1}`;
    return {
      term,
      context: item.text,
      timestamp_sec: item.sec,
      timestamp_label: formatTimestamp(item.sec)
    };
  });

  if (!concepts.length) {
    const fallbackCtx = intention ? `Primary study objective: ${intention}` : `Review session for ${videoTitle}`;
    concepts.push({ term: 'Core Objective', context: fallbackCtx, timestamp_sec: 0, timestamp_label: '00:00' });
  }

  const takeaways = concepts.slice(0, 5).map((c) => `[${c.timestamp_label}] ${c.term}: ${truncateText(c.context, 130)}`);
  const conceptMap = concepts.slice(0, 8).map((c) => ({
    term: c.term,
    context: truncateText(c.context, 120),
    timestamp_sec: c.timestamp_sec,
    timestamp_label: c.timestamp_label
  }));
  const studyPlan = [
    `Recall the definition and role of "${concepts[0].term}" without checking your notes.`,
    concepts.length > 1
      ? `Compare "${concepts[0].term}" with "${concepts[concepts.length - 1].term}" in 2 sentences.`
      : 'Add 2+ concrete examples from the lecture to reinforce retention.',
    'Complete the Quiz and flip all Flashcards below before ending the sprint.'
  ];

  const fallbackDistractors = [
    'Deferred for later review without active verification',
    'Unrelated UI detail outside the lecture objective',
    'Passive background reference without conceptual anchor'
  ];

  const quiz = concepts.slice(0, 5).map((c, idx) => {
    const others = concepts.filter((_, j) => j !== idx).map((o) => truncateText(o.context, 110));
    const correct = truncateText(c.context, 110);
    const opts = [correct];
    for (const o of [...others, ...fallbackDistractors]) {
      if (opts.length >= 4) break;
      if (o && !opts.includes(o)) opts.push(o);
    }
    const ansIdx = idx % opts.length;
    if (ansIdx !== 0) {
      const tmp = opts[0];
      opts[0] = opts[ansIdx];
      opts[ansIdx] = tmp;
    }
    return {
      id: `q${idx + 1}`,
      timestamp_sec: c.timestamp_sec,
      timestamp_label: c.timestamp_label,
      question: `In "${truncateText(videoTitle, 48)}", what best describes "${c.term}"?`,
      prompt: `In "${truncateText(videoTitle, 48)}", what best describes "${c.term}"?`,
      options: opts,
      correctIndex: ansIdx,
      answer_index: ansIdx,
      explanation: `Grounded at ${c.timestamp_label}: ${truncateText(c.context, 160)}`
    };
  });

  const flashcards = concepts.slice(0, 6).map((c, idx) => ({
    id: `fc${idx + 1}`,
    front: `Explain "${c.term}" (${truncateText(videoTitle, 40)})`,
    back: truncateText(c.context, 220)
  }));

  const summaryObj = {
    headline: `${truncateText(videoTitle, 64)} — Offline Synthesis`,
    executive_brief: `Synthesized ${concepts.length} concept${concepts.length === 1 ? '' : 's'} for "${videoTitle}".`,
    key_takeaways: takeaways,
    takeaways,
    concept_map: conceptMap,
    conceptMap,
    action_items: studyPlan,
    studyPlan
  };

  const payload = {
    api_version: 'v1',
    engine: 'doshe-pages-offline-v1',
    ai_provider: 'offline',
    fallback_used: true,
    latency_ms: Number((performance.now() - t0).toFixed(2)),
    mode: normalizedMode,
    context: { video_id: videoId || null, video_title: videoTitle }
  };

  if (normalizedMode === 'summary' || normalizedMode === 'plan') {
    payload.summary = summaryObj;
    payload.studyPlan = studyPlan;
  } else if (normalizedMode === 'quiz') {
    payload.quiz = quiz;
  } else if (normalizedMode === 'flashcards') {
    payload.flashcards = flashcards;
  } else {
    payload.summary = summaryObj;
    payload.studyPlan = studyPlan;
    payload.quiz = quiz;
    payload.flashcards = flashcards;
  }
  return payload;
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const json = (data, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });

  let body;
  try {
    body = await request.json();
  } catch (_) {
    return json({ api_version: 'v1', error: { code: 'BAD_JSON', message: 'Malformed JSON body.' } }, 400);
  }

  const rawMode = typeof body?.mode === 'string' ? body.mode.trim() : 'study_pack';
  if (!VALID_MODES.has(rawMode)) {
    return json({
      api_version: 'v1',
      error: { code: 'INVALID_MODE', message: 'mode must be one of: pack, study_pack, summary, quiz, flashcards, plan.' }
    }, 400);
  }

  const videoId = String(body.videoId || body.video_id || '').trim();
  const videoTitle = String(body.videoTitle || body.video_title || (videoId ? `Study Stream (${videoId})` : 'FocusTube Study Session')).trim().slice(0, 200);
  const intention = String(body.intention || '').trim().slice(0, 280);
  const transcript = String(body.transcript || '').trim().slice(0, 14000);
  const notes = Array.isArray(body.notes) ? body.notes.slice(0, 100) : [];

  if (!notes.length && !transcript && !intention && !videoTitle && !videoId) {
    return json({
      api_version: 'v1',
      error: { code: 'EMPTY_CONTEXT', message: 'Provide notes, transcript context, videoId/videoTitle, or intention.' }
    }, 400);
  }

  const headerKey = String(request.headers.get('x-gemini-api-key') || '').trim();
  const envKey = String(env?.GEMINI_API_KEY || '').trim();
  const apiKey = headerKey || envKey;
  const model = String(env?.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim() || 'gemini-3.5-flash-lite';

  if (!apiKey) {
    return json(runOfflineFallback({ mode: rawMode, videoId, videoTitle, notes, transcript, intention }));
  }

  const t0 = performance.now();
  const normalizedMode = rawMode === 'pack' ? 'study_pack' : rawMode;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);

  const notesText = notes
    .filter((n) => n && String(n.note_text || '').trim())
    .slice(0, 40)
    .map((n) => `[${formatTimestamp(n.timestamp_sec)}] ${String(n.note_text).trim()}`)
    .join('\n');

  const promptParts = [
    'You are the DOSHE AI Study Coach. Generate a high-precision, strictly grounded study pack.',
    `Video Title: ${videoTitle}`,
    intention ? `User Intention: ${intention}` : '',
    notesText ? `Timestamped Notes:\n${notesText}` : '',
    transcript ? `Transcript / Syllabus Context:\n${transcript}` : '',
    `Requested Mode: ${normalizedMode}.`,
    `Return ONLY valid JSON matching these exact top-level keys:\n` +
      `{\n` +
      `  "summary": "Concise 2-3 sentence synthesis grounded in the provided title, notes, and transcript.",\n` +
      `  "takeaways": ["3-5 crisp bullet takeaways"],\n` +
      `  "conceptMap": [{ "term": "Concept name", "context": "Short explanation", "timestampLabel": "00:00" }],\n` +
      `  "studyPlan": ["3-4 concrete actionable revision steps"],\n` +
      `  "quiz": [{ "question": "Specific question", "options": ["Choice A", "Choice B", "Choice C", "Choice D"], "correctIndex": 0, "explanation": "Why this is right" }],\n` +
      `  "flashcards": [{ "front": "Active recall prompt", "back": "Concise answer" }]\n` +
      `}\n` +
      `Include 4-5 realistic MCQs (zero generic boilerplate) and 4-6 flashcards.`
  ].filter(Boolean);

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptParts.join('\n\n') }] }],
        generationConfig: {
          temperature: 0.4,
          responseMimeType: 'application/json'
        }
      })
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      const errDetail = errBody?.error?.message || errBody?.message || '';
      const notice = res.status === 429
        ? `Gemini rate limit (429)${errDetail ? `: ${errDetail}` : ''} — switched to Offline Coach.`
        : errDetail
          ? `Gemini API error (${res.status}): ${errDetail} — using Offline Coach.`
          : `Gemini API error (${res.status}) — using Offline Coach.`;
      return json({ ...runOfflineFallback({ mode: normalizedMode, videoId, videoTitle, notes, transcript, intention }), notice });
    }

    const rawJson = await res.json();
    const rawText = String(rawJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}')
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(rawText || '{}');
    const takeaways = Array.isArray(parsed.takeaways) ? parsed.takeaways.slice(0, 6).map(String) : [];
    const studyPlan = Array.isArray(parsed.studyPlan) ? parsed.studyPlan.slice(0, 5).map(String) : [];
    const conceptMap = Array.isArray(parsed.conceptMap)
      ? parsed.conceptMap.slice(0, 8).map((c) => ({
          term: String(c?.term || 'Concept'),
          context: String(c?.context || ''),
          timestamp_label: String(c?.timestampLabel || '00:00'),
          timestamp_sec: 0
        }))
      : [];
    const quiz = Array.isArray(parsed.quiz)
      ? parsed.quiz
          .filter((q) => q && q.question && Array.isArray(q.options) && q.options.length >= 2)
          .slice(0, 5)
          .map((q, idx) => {
            const opts = q.options.slice(0, 4).map(String);
            while (opts.length < 4) opts.push('None of the above');
            const cIdx = Math.max(0, Math.min(3, Number.parseInt(q.correctIndex, 10) || 0));
            return {
              id: `gq${idx + 1}`,
              question: String(q.question),
              prompt: String(q.question),
              options: opts,
              correctIndex: cIdx,
              answer_index: cIdx,
              explanation: String(q.explanation || 'Review the concept brief above.'),
              timestamp_sec: 0,
              timestamp_label: 'AI'
            };
          })
      : [];
    const flashcards = Array.isArray(parsed.flashcards)
      ? parsed.flashcards
          .filter((f) => f && f.front && f.back)
          .slice(0, 6)
          .map((f, idx) => ({ id: `gfc${idx + 1}`, front: String(f.front), back: String(f.back) }))
      : [];

    const summaryObj = {
      headline: `${truncateText(videoTitle, 64)} — Gemini Synthesis`,
      executive_brief: String(parsed.summary || ''),
      key_takeaways: takeaways,
      takeaways,
      concept_map: conceptMap,
      conceptMap,
      action_items: studyPlan,
      studyPlan
    };

    const payload = {
      api_version: 'v1',
      engine: `gemini-${model}`,
      ai_provider: 'gemini',
      fallback_used: false,
      latency_ms: Number((performance.now() - t0).toFixed(2)),
      mode: normalizedMode,
      context: { video_id: videoId || null, video_title: videoTitle }
    };
    if (normalizedMode === 'summary' || normalizedMode === 'plan') {
      payload.summary = summaryObj;
      payload.studyPlan = studyPlan;
    } else if (normalizedMode === 'quiz') {
      payload.quiz = quiz;
    } else if (normalizedMode === 'flashcards') {
      payload.flashcards = flashcards;
    } else {
      payload.summary = summaryObj;
      payload.studyPlan = studyPlan;
      payload.quiz = quiz;
      payload.flashcards = flashcards;
    }
    return json(payload);
  } catch (err) {
    const notice = err?.name === 'AbortError'
      ? 'Gemini request timed out — switched to Offline Coach.'
      : 'Gemini temporarily unreachable — switched to Offline Coach.';
    return json({ ...runOfflineFallback({ mode: normalizedMode, videoId, videoTitle, notes, transcript, intention }), notice });
  } finally {
    clearTimeout(timer);
  }
}
