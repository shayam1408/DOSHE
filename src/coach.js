const { performance } = require('node:perf_hooks');

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'this', 'with', 'from', 'into', 'your', 'about',
  'what', 'when', 'where', 'which', 'while', 'have', 'has', 'had', 'were', 'was',
  'are', 'been', 'being', 'will', 'would', 'could', 'should', 'can', 'may',
  'not', 'but', 'also', 'than', 'then', 'them', 'they', 'their', 'there', 'these',
  'those', 'some', 'such', 'more', 'most', 'only', 'very', 'just', 'like', 'how',
  'why', 'who', 'each', 'other', 'between', 'through', 'during', 'before', 'after',
  'above', 'below', 'under', 'over', 'again', 'further', 'here', 'both', 'each',
  'using', 'used', 'make', 'makes', 'made', 'need', 'needs', 'note', 'notes',
  'video', 'lecture', 'part', 'section', 'example', 'thing', 'things'
]);

/**
 * Format seconds into MM:SS or HH:MM:SS.
 */
function formatTimestamp(totalSec) {
  const sec = Math.max(0, Math.floor(Number(totalSec) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(rem)}` : `${pad(mins)}:${pad(rem)}`;
}

/**
 * Strip lightweight Markdown syntax so summaries/questions read cleanly.
 */
function stripMarkdown(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>-]{1,3}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Deterministic 32-bit FNV-1a hash for stable option placement without randomness.
 */
function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Extract structured concept candidates from a single note.
 */
function extractConceptsFromNote(note) {
  const raw = String(note.note_text || '');
  const clean = stripMarkdown(raw);
  const ts = Math.max(0, Math.floor(Number(note.timestamp_sec) || 0));
  const tsLabel = formatTimestamp(ts);

  // Look for explicit "Term: explanation" or "Term - explanation" or "Term -> explanation"
  const defMatch = clean.match(/^([A-Za-z0-9][A-Za-z0-9\s/+._-]{1,42}?)\s*(?::|->|=>|=|—|\s-\s)\s+(.{8,})$/);
  if (defMatch) {
    return {
      term: defMatch[1].trim(),
      context: defMatch[2].trim(),
      clean,
      timestamp_sec: ts,
      timestamp_label: tsLabel
    };
  }

  // Look for backticked term
  const codeMatch = raw.match(/`([^`]{2,40})`/);
  if (codeMatch) {
    return {
      term: codeMatch[1].trim(),
      context: clean,
      clean,
      timestamp_sec: ts,
      timestamp_label: tsLabel
    };
  }

  // Fallback to strongest keyword or opening noun phrase
  const words = clean
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w.toLowerCase()));

  const term = words[0]
    ? words[0].charAt(0).toUpperCase() + words[0].slice(1)
    : `Segment ${tsLabel}`;

  return {
    term,
    context: clean,
    clean,
    timestamp_sec: ts,
    timestamp_label: tsLabel
  };
}

/**
 * Rank top keywords across all notes by term frequency.
 */
function extractTopKeywords(notes, limit = 6) {
  const counts = new Map();
  for (const n of notes) {
    const clean = stripMarkdown(n.note_text).toLowerCase();
    const tokens = clean.match(/[a-z0-9][a-z0-9-]{2,}/g) || [];
    for (const token of tokens) {
      if (STOP_WORDS.has(token) || /^\d+$/.test(token)) continue;
      counts.set(token, (counts.get(token) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([word]) => word);
}

/**
 * Truncate string gracefully at word boundary.
 */
function truncateText(text, maxLen = 140) {
  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen - 1);
  const spaceIdx = cut.lastIndexOf(' ');
  return `${spaceIdx > 40 ? cut.slice(0, spaceIdx) : cut}…`;
}

/**
 * Deterministically rotate an array by an offset and return the new index of item 0.
 */
function rotateOptions(correct, distractors, seedKey) {
  const unique = [correct];
  for (const d of distractors) {
    if (d && !unique.includes(d)) unique.push(d);
    if (unique.length === 4) break;
  }
  const fallbackPool = [
    'Deferred for later review without active verification',
    'Unrelated background noise outside the stated objective',
    'Passive consumption without timestamped synthesis',
    'Skipped segment lacking an explicit cognitive anchor'
  ];
  for (const fb of fallbackPool) {
    if (unique.length === 4) break;
    if (!unique.includes(fb)) unique.push(fb);
  }

  const shift = hashString(seedKey) % unique.length;
  const rotated = unique.map((_, idx) => unique[(idx + shift) % unique.length]);
  const answerIndex = rotated.indexOf(correct);
  return { options: rotated, answerIndex };
}

/**
 * Build deterministic quiz items from extracted concepts.
 */
function buildQuizQuestions(concepts, videoTitle, topKeywords) {
  const questions = [];
  const maxQuestions = Math.min(5, Math.max(1, concepts.length));

  for (let i = 0; i < maxQuestions; i += 1) {
    const item = concepts[i];
    const otherConcepts = concepts.filter((_, idx) => idx !== i);

    if (i % 2 === 0 || concepts.length === 1) {
      // Concept -> explanation recall
      const correct = truncateText(item.context, 110);
      const distractors = otherConcepts.map((c) => truncateText(c.context, 110));
      if (distractors.length < 3 && topKeywords.length > 0) {
        distractors.push(
          `Focuses exclusively on unrelated ${topKeywords[0]} benchmarks without ${item.term} context`
        );
      }
      const { options, answerIndex } = rotateOptions(
        correct,
        distractors,
        `${item.term}:${item.timestamp_sec}:exp`
      );
      questions.push({
        id: `q${i + 1}`,
        type: 'concept_recall',
        timestamp_sec: item.timestamp_sec,
        timestamp_label: item.timestamp_label,
        prompt: `At ${item.timestamp_label} in "${truncateText(videoTitle, 48)}", what key insight is captured for "${item.term}"?`,
        options,
        answer_index: answerIndex,
        explanation: `Anchored at ${item.timestamp_label}: ${truncateText(item.clean, 160)}`
      });
    } else {
      // Timestamp -> concept anchor recall
      const correct = `${item.term} (${item.timestamp_label})`;
      const distractors = otherConcepts.map((c) => `${c.term} (${c.timestamp_label})`);
      const { options, answerIndex } = rotateOptions(
        correct,
        distractors,
        `${item.term}:${item.timestamp_sec}:ts`
      );
      questions.push({
        id: `q${i + 1}`,
        type: 'timestamp_anchor',
        timestamp_sec: item.timestamp_sec,
        timestamp_label: item.timestamp_label,
        prompt: `Which concept corresponds to this study note: "${truncateText(item.context, 100)}"?`,
        options,
        answer_index: answerIndex,
        explanation: `This note belongs to "${item.term}" logged at ${item.timestamp_label}.`
      });
    }
  }

  return questions;
}

/**
 * Split raw transcript / syllabus text into structured study snippets when timestamped notes are absent or supplemented.
 */
function transcriptToNotes(transcript) {
  const raw = String(transcript || '').trim();
  if (!raw) return [];
  const lines = raw
    .split(/\r?\n+|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 12);
  return lines.slice(0, 12).map((line, idx) => ({
    timestamp_sec: idx * 30,
    note_text: line
  }));
}

/**
 * Build interactive flashcards (4-6 Q&A pairs) from extracted concepts and keywords.
 */
function buildFlashcards(concepts, videoTitle, topKeywords) {
  const cards = concepts.slice(0, 6).map((c, idx) => ({
    id: `fc${idx + 1}`,
    front: `What is the core idea of "${c.term}" in ${truncateText(videoTitle, 44)}?`,
    back: `${truncateText(c.context, 220)}${c.timestamp_sec > 0 ? ` (@ ${c.timestamp_label})` : ''}`
  }));

  if (cards.length < 4 && topKeywords.length > 0) {
    for (const kw of topKeywords) {
      if (cards.length >= 4) break;
      const related = concepts.find((c) => c.clean.toLowerCase().includes(kw.toLowerCase()));
      cards.push({
        id: `fc${cards.length + 1}`,
        front: `How does "${kw}" relate to "${truncateText(videoTitle, 42)}"?`,
        back: related
          ? truncateText(related.context, 220)
          : `Key recurring concept identified across your captured study material for ${videoTitle}.`
      });
    }
  }

  return cards.slice(0, 6);
}

/**
 * Execute the DOSHE AI Study Coach v1 deterministic local engine (<120ms, zero network).
 */
function runLocalStudyCoach({
  mode = 'study_pack',
  video_id = '',
  video_title = 'FocusTube Study Session',
  notes = [],
  transcript = '',
  intention = ''
}) {
  const t0 = performance.now();
  const normalizedMode = mode === 'pack' ? 'study_pack' : mode;

  const explicitNotes = [...notes]
    .filter((n) => n && String(n.note_text || '').trim().length > 0)
    .sort((a, b) => (Number(a.timestamp_sec) || 0) - (Number(b.timestamp_sec) || 0));

  const transcriptNotes = explicitNotes.length < 4 ? transcriptToNotes(transcript) : [];
  const sortedNotes = [...explicitNotes, ...transcriptNotes].slice(0, 24);

  const concepts = sortedNotes.map(extractConceptsFromNote);
  const topKeywords = extractTopKeywords(sortedNotes, 6);

  // If caller provided only title + intention with zero notes/transcript, synthesize 1 anchor concept
  if (concepts.length === 0) {
    const fallbackText = intention
      ? `Primary study objective: ${intention}`
      : `Structured review session for ${video_title}`;
    concepts.push({
      term: topKeywords[0] || 'Core Objective',
      context: fallbackText,
      clean: fallbackText,
      timestamp_sec: 0,
      timestamp_label: '00:00'
    });
  }

  const minTs = concepts[0].timestamp_sec;
  const maxTs = concepts[concepts.length - 1].timestamp_sec;
  const spanSec = Math.max(0, maxTs - minTs);

  const keywordSummary = topKeywords.length > 0
    ? topKeywords.slice(0, 4).join(', ')
    : concepts.slice(0, 3).map((c) => c.term).join(', ');

  const takeaways = concepts
    .slice(0, 5)
    .map((c) => `[${c.timestamp_label}] ${c.term}: ${truncateText(c.context, 130)}`);

  const conceptMap = concepts.slice(0, 8).map((c) => ({
    term: c.term,
    timestamp_sec: c.timestamp_sec,
    timestamp_label: c.timestamp_label,
    context: truncateText(c.context, 120)
  }));

  const studyPlan = [
    `Review ${concepts[0].term} and explain it in 2 sentences using active recall without peeking at notes.`,
    concepts.length > 1
      ? `Map how ${concepts[0].term} connects to ${concepts[concepts.length - 1].term} during your next 25m sprint.`
      : 'Add 2+ follow-up notes or examples to expand your recall deck.',
    'Complete all Quiz items and flip every Flashcard below before marking this stream complete.'
  ];

  const summary = {
    headline: `${truncateText(video_title, 64)} — Cognitive Synthesis`,
    executive_brief:
      `Captured ${sortedNotes.length || 1} study anchor${sortedNotes.length === 1 ? '' : 's'} ` +
      (spanSec > 0 ? `spanning ${formatTimestamp(minTs)} to ${formatTimestamp(maxTs)}. ` : '. ') +
      `Core conceptual clusters: ${keywordSummary || 'primary study objective'}.` +
      (intention ? ` Aligned with intention: "${truncateText(intention, 90)}".` : ''),
    key_takeaways: takeaways,
    takeaways,
    concept_map: conceptMap,
    conceptMap,
    action_items: studyPlan,
    studyPlan
  };

  const quiz = buildQuizQuestions(concepts, video_title, topKeywords).map((q) => ({
    ...q,
    question: q.prompt,
    correctIndex: q.answer_index
  }));
  const flashcards = buildFlashcards(concepts, video_title, topKeywords);

  const response = {
    api_version: 'v1',
    engine: 'doshe-local-coach-v1',
    ai_provider: 'offline',
    fallback_used: true,
    latency_ms: 0,
    mode: normalizedMode,
    context: {
      video_id: video_id || null,
      video_title,
      note_count: explicitNotes.length,
      transcript_used: Boolean(String(transcript || '').trim()),
      total_span_sec: spanSec,
      keywords: topKeywords
    }
  };

  if (normalizedMode === 'summary' || normalizedMode === 'plan') {
    response.summary = summary;
    response.studyPlan = studyPlan;
  } else if (normalizedMode === 'quiz') {
    response.quiz = quiz;
  } else if (normalizedMode === 'flashcards') {
    response.flashcards = flashcards;
  } else {
    response.summary = summary;
    response.studyPlan = studyPlan;
    response.quiz = quiz;
    response.flashcards = flashcards;
  }

  response.latency_ms = Number((performance.now() - t0).toFixed(2));
  return response;
}

/**
 * Call Google Gemini REST API (generateContent with strict JSON schema) and normalize to DOSHE v1 contract.
 * Never throws; on error/rate-limit/timeout, falls back cleanly to runLocalStudyCoach with a clear notice.
 */
async function runGeminiStudyCoach({
  apiKey,
  model = 'gemini-2.5-flash',
  mode = 'study_pack',
  video_id = '',
  video_title = 'FocusTube Study Session',
  notes = [],
  transcript = '',
  intention = ''
}) {
  const cleanKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!cleanKey) {
    return runLocalStudyCoach({ mode, video_id, video_title, notes, transcript, intention });
  }

  const t0 = performance.now();
  const normalizedMode = mode === 'pack' ? 'study_pack' : mode;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 18000);

  const notesText = (notes || [])
    .slice(0, 40)
    .map((n) => `[${formatTimestamp(n.timestamp_sec)}] ${String(n.note_text || '').trim()}`)
    .join('\n');

  const promptParts = [
    `You are the DOSHE AI Study Coach. Generate a high-precision, strictly grounded study pack for this topic.`,
    `Video Title: ${video_title}`,
    intention ? `User Study Intention: ${intention}` : '',
    notesText ? `Timestamped User Notes:\n${notesText}` : '',
    transcript ? `Pasted Transcript / Syllabus Context:\n${String(transcript).slice(0, 12000)}` : '',
    `Requested Mode: ${normalizedMode}.`,
    `Requirements: Make quiz questions specific (no generic boilerplate options), 4 options each with correctIndex (0..3), 3-5 takeaways, 3-4 concrete studyPlan steps, and 4-6 concise active-recall flashcards.`
  ].filter(Boolean);

  const responseSchema = {
    type: 'OBJECT',
    properties: {
      summary: { type: 'STRING' },
      takeaways: { type: 'ARRAY', items: { type: 'STRING' } },
      conceptMap: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            term: { type: 'STRING' },
            context: { type: 'STRING' },
            timestampLabel: { type: 'STRING' }
          },
          required: ['term', 'context']
        }
      },
      studyPlan: { type: 'ARRAY', items: { type: 'STRING' } },
      quiz: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            question: { type: 'STRING' },
            options: { type: 'ARRAY', items: { type: 'STRING' } },
            correctIndex: { type: 'INTEGER' },
            explanation: { type: 'STRING' }
          },
          required: ['question', 'options', 'correctIndex', 'explanation']
        }
      },
      flashcards: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            front: { type: 'STRING' },
            back: { type: 'STRING' }
          },
          required: ['front', 'back']
        }
      }
    },
    required: ['summary', 'takeaways', 'conceptMap', 'studyPlan', 'quiz', 'flashcards']
  };

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cleanKey)}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: promptParts.join('\n\n') }] }],
        generationConfig: {
          temperature: 0.3,
          responseMimeType: 'application/json',
          responseSchema
        }
      })
    });

    if (!res.ok) {
      let notice = `Gemini API error (${res.status}) — using Offline Coach.`;
      if (res.status === 429) notice = 'Gemini rate limit (429) reached — switched to Offline Coach. Add your own key anytime.';
      else if (res.status === 400 || res.status === 401 || res.status === 403) {
        notice = 'Gemini API key invalid or unauthorized — using Offline Coach.';
      }
      const fb = runLocalStudyCoach({ mode: normalizedMode, video_id, video_title, notes, transcript, intention });
      return { ...fb, notice };
    }

    const rawJson = await res.json();
    const rawText = rawJson?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(rawText);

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
              explanation: String(q.explanation || 'Review the highlighted section above.'),
              timestamp_sec: 0,
              timestamp_label: 'AI'
            };
          })
      : [];

    const flashcards = Array.isArray(parsed.flashcards)
      ? parsed.flashcards
          .filter((f) => f && f.front && f.back)
          .slice(0, 6)
          .map((f, idx) => ({
            id: `gfc${idx + 1}`,
            front: String(f.front),
            back: String(f.back)
          }))
      : [];

    const summaryObj = {
      headline: `${truncateText(video_title, 64)} — Gemini Synthesis`,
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
      context: {
        video_id: video_id || null,
        video_title,
        note_count: notes.length,
        transcript_used: Boolean(String(transcript || '').trim())
      }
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
  } catch (err) {
    const notice = err?.name === 'AbortError'
      ? 'Gemini request timed out — switched to Offline Coach.'
      : 'Gemini temporarily unreachable — switched to Offline Coach.';
    const fb = runLocalStudyCoach({ mode: normalizedMode, video_id, video_title, notes, transcript, intention });
    return { ...fb, notice };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  runLocalStudyCoach,
  runGeminiStudyCoach,
  formatTimestamp
};
