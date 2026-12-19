/**
 * Brief = cahier des charges exécutable.
 * Invalid states stay unrepresentable via normalizeBrief.
 */

export function newSessionId() {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function emptySession() {
  return {
    id: newSessionId(),
    messages: [],
    brief: null,
    run: null,
    updatedAt: Date.now(),
  };
}

export function normalizeBrief(raw = {}) {
  const tasks = Array.isArray(raw.tasks) ? raw.tasks : [];
  return {
    title: String(raw.title || 'Sans titre').slice(0, 120),
    goal: String(raw.goal || '').slice(0, 2000),
    parallel: raw.parallel !== false,
    maxWorkers: Math.min(8, Math.max(1, Number(raw.maxWorkers) || 4)),
    loop: {
      enabled: !!(raw.loop && raw.loop.enabled),
      maxRounds: Math.min(20, Math.max(1, Number(raw.loop?.maxRounds) || 3)),
      until: String(raw.loop?.until || '').slice(0, 500),
    },
    tasks: tasks.slice(0, 12).map((t, i) => ({
      id: String(t.id || `t${i + 1}`),
      title: String(t.title || `Tâche ${i + 1}`).slice(0, 120),
      instructions: String(t.instructions || t.goal || '').slice(0, 4000),
      startUrl: t.startUrl ? String(t.startUrl).slice(0, 2000) : null,
      maxSteps: Math.min(30, Math.max(3, Number(t.maxSteps) || 12)),
    })),
    status: 'ready',
    createdAt: Date.now(),
  };
}

export function briefToMarkdown(brief) {
  if (!brief) return '';
  const lines = [
    `# ${brief.title}`,
    '',
    brief.goal,
    '',
    `Parallèle: ${brief.parallel ? 'oui' : 'non'} (max ${brief.maxWorkers} onglets)`,
  ];
  if (brief.loop?.enabled) {
    lines.push(`Boucle: jusqu’à ${brief.loop.maxRounds} tours — ${brief.loop.until || 'condition non précisée'}`);
  }
  lines.push('', '## Tâches');
  for (const t of brief.tasks || []) {
    lines.push(`### ${t.title}`);
    if (t.startUrl) lines.push(`URL: ${t.startUrl}`);
    lines.push(t.instructions, '');
  }
  return lines.join('\n');
}

export const BRIEF_SYSTEM = `Tu es l'architecte d'automatisation WSAI Chrome.
L'utilisateur décrit ce qu'il veut automatiser dans Chrome (recherches, parcours web, collectes, vérifications).

Ton job en conversation:
1. Clarifier si besoin (peu de questions, concrètes).
2. Quand tu as assez d'info, produire un cahier des charges exécutable.

Quand tu produis le cahier des charges, réponds UNIQUEMENT avec un JSON valide (pas de markdown) de forme:
{
  "reply": "court message humain pour l'utilisateur",
  "brief": {
    "title": "...",
    "goal": "objectif global",
    "parallel": true,
    "maxWorkers": 4,
    "loop": { "enabled": false, "maxRounds": 3, "until": "" },
    "tasks": [
      {
        "id": "t1",
        "title": "...",
        "startUrl": "https://...",
        "instructions": "étapes concrètes pour un worker onglet",
        "maxSteps": 12
      }
    ]
  }
}

Règles:
- Une tâche = un fil de travail, idéalement un onglet.
- Pour plusieurs recherches / sites en parallèle: une tâche par recherche, parallel=true.
- startUrl si connue, sinon null.
- loop.enabled=true seulement si l'utilisateur demande de répéter / surveiller / jusqu'à une condition.
- Pas de secrets, pas de credentials dans le brief.
- Si tu n'as pas encore assez pour un brief, renvoie { "reply": "...", "brief": null }.`;

export const WORKER_SYSTEM = `Tu pilotes UN onglet Chrome via des outils.
Tu reçois: instructions de la tâche, URL/titre, snapshot interactif (refs e1, e2…).

Réponds UNIQUEMENT en JSON:
{
  "thought": "une phrase",
  "done": false,
  "success": false,
  "summary": "",
  "action": { "tool": "click|type|navigate|press|scroll|wait|screenshot|get_text|find|activate_tab", "args": { } }
}

Règles:
- Un seul action à la fois.
- Utilise les refs du snapshot (ex. "e3") pour click/type.
- done=true quand la tâche est terminée (success true/false + summary).
- Si la page n'est pas prête: wait avec ms ou selector.
- Pas de javascript dangereux, pas d'exfiltration.`;
