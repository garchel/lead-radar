import { getDb, importFromJson } from './schema';
import { eventHub } from '../events/eventHub';
import { StoredLead, Schedule, LeadInteraction, InteractionOutcome, Project, PipelineStatus, City, BusinessCategory, SiteAudit, LeadPriority, WebsiteStatus, BrandSnapshot, ClientProfile } from './types';
import { getLeadIdentityCandidates, normalizeText, normalizePhone, phoneVariants } from '../services/leadIdentity';
import type { Job } from '../jobs/queueManager';
import path from 'path';
import fs from 'fs';

/* ------------------------------------------------------------------ */
/*  Auto‑migrate from legacy JSON on first load                        */
/* ------------------------------------------------------------------ */
const DATA_DIR = process.env.LEADRADAR_DATA_DIR || path.join(process.cwd(), 'data');
const JSON_PATH = path.join(DATA_DIR, 'db.json');
// Skip legacy JSON auto-migration when running with an isolated test DB,
// so tests never touch / rename the user's real data/db.json.
const TEST_DB_ISOLATED = Boolean(process.env.LEADRADAR_DB_PATH);
if (!TEST_DB_ISOLATED && fs.existsSync(JSON_PATH)) {
  const imported = importFromJson(JSON_PATH);
  if (imported > 0) {
    console.log(`Migração automática: ${imported} registros importados para SQLite.`);
    fs.renameSync(JSON_PATH, JSON_PATH + '.backup');
  }
}

/* ------------------------------------------------------------------ */
/*  Internal helpers — row <-> object mapping                          */
/* ------------------------------------------------------------------ */
function rowToLead(row: any): StoredLead {
  return {
    id: row.id, name: row.name,
    category: row.category || undefined,
    address: row.address || undefined,
    neighborhood: row.neighborhood || undefined,
    city: row.city || undefined,
    state: row.state || undefined,
    phone: row.phone || undefined,
    email: row.email || undefined,
    cnpj: row.cnpj || undefined,
    googlePlaceId: row.google_place_id || undefined,
    rating: row.rating ?? undefined,
    reviewsCount: row.reviews_count ?? undefined,
    websiteStatus: row.website_status || undefined,
    websiteUrl: row.website_url || undefined,
    instagramHandle: row.instagram_handle || undefined,
    lat: row.lat ?? undefined, lng: row.lng ?? undefined,
    opportunityScore: row.opportunity_score ?? undefined,
    opportunityLevel: row.opportunity_level || undefined,
    estimatedValue: row.estimated_value || undefined,
    keyInsights: row.key_insights ? JSON.parse(row.key_insights) : undefined,
    pipelineStatus: row.pipeline_status || 'prospect',
    notes: row.notes || undefined,
    isTest: Boolean(row.is_test),
    analysis: row.analysis ? JSON.parse(row.analysis) : undefined,
    normalizedName: row.normalized_name || undefined,
    normalizedCity: row.normalized_city || undefined,
    normalizedPhone: row.normalized_phone || undefined,
    lastContactAt: row.last_contact_at || undefined,
    lastResponseAt: row.last_response_at || undefined,
    lastContactOutcome: row.last_contact_outcome || undefined,
    nextContactAt: row.next_contact_at || undefined,
    contactAttempts: row.contact_attempts ?? 0,
    doNotContact: Boolean(row.do_not_contact),
    siteAudit: row.site_audit_json ? JSON.parse(row.site_audit_json) : undefined,
    brandSnapshot: row.brand_snapshot_json ? JSON.parse(row.brand_snapshot_json) : undefined,
    clientProfile: row.client_profile_json ? JSON.parse(row.client_profile_json) : undefined,
    dmName: row.dm_name || undefined,
    dmPhone: row.dm_phone || undefined,
    dmSource: row.dm_source || undefined,
    dmSetAt: row.dm_set_at || undefined,
    searchCategory: row.search_category || undefined,
    whatsappStatus: row.whatsapp_status || 'unknown',
    whatsappCheckedAt: row.whatsapp_checked_at || undefined,
    priorityScore: row.priority_score ?? undefined,
    priorityLevel: row.priority_level || undefined,
    priorityReasons: row.priority_reasons ? JSON.parse(row.priority_reasons) : undefined,
    savedAt: row.saved_at || undefined,
    updatedAt: row.updated_at || undefined,
  };
}

function leadToRow(lead: StoredLead): any {
  return {
    id: lead.id, name: lead.name,
    category: lead.category || null,
    address: lead.address || null,
    neighborhood: lead.neighborhood || null,
    city: lead.city || null, state: lead.state || null,
    phone: lead.phone || null, email: lead.email || null, cnpj: lead.cnpj || null,
    google_place_id: lead.googlePlaceId || null,
    rating: lead.rating ?? null,
    reviews_count: lead.reviewsCount ?? null,
    website_status: lead.websiteStatus || null,
    website_url: lead.websiteUrl || null,
    instagram_handle: lead.instagramHandle || null,
    lat: lead.lat ?? null, lng: lead.lng ?? null,
    opportunity_score: lead.opportunityScore ?? null,
    opportunity_level: lead.opportunityLevel || null,
    estimated_value: lead.estimatedValue || null,
    key_insights: lead.keyInsights ? JSON.stringify(lead.keyInsights) : null,
    pipeline_status: lead.pipelineStatus || 'prospect',
    notes: lead.notes || null,
    is_test: lead.isTest ? 1 : 0,
    analysis: lead.analysis ? JSON.stringify(lead.analysis) : null,
    normalized_name: lead.normalizedName || normalizeText(lead.name) || null,
    normalized_city: lead.normalizedCity || normalizeText(lead.city) || null,
    normalized_phone: lead.normalizedPhone || normalizePhone(lead.phone) || null,
    last_contact_at: lead.lastContactAt || null,
    last_response_at: lead.lastResponseAt || null,
    last_contact_outcome: lead.lastContactOutcome || null,
    next_contact_at: lead.nextContactAt || null,
    contact_attempts: lead.contactAttempts ?? 0,
    do_not_contact: lead.doNotContact ? 1 : 0,
    site_audit_json: lead.siteAudit ? JSON.stringify(lead.siteAudit) : null,
    brand_snapshot_json: lead.brandSnapshot ? JSON.stringify(lead.brandSnapshot) : null,
    client_profile_json: lead.clientProfile ? JSON.stringify(lead.clientProfile) : null,
    search_category: lead.searchCategory || null,
    whatsapp_status: lead.whatsappStatus || 'unknown',
    whatsapp_checked_at: lead.whatsappCheckedAt || null,
    priority_score: lead.priorityScore ?? null,
    priority_level: lead.priorityLevel || null,
    priority_reasons: lead.priorityReasons ? JSON.stringify(lead.priorityReasons) : null,
    saved_at: lead.savedAt || null,
    updated_at: lead.updatedAt || null,
  };
}

function rowToJob(row: any): Job {
  return {
    id: row.id, type: row.type, title: row.title,
    status: row.status, progress: row.progress,
    payload: row.payload ? JSON.parse(row.payload) : {},
    result: row.result ? JSON.parse(row.result) : undefined,
    error: row.error || undefined,
    logs: row.logs ? JSON.parse(row.logs) : [],
    createdAt: row.created_at,
    startedAt: row.started_at || undefined,
    completedAt: row.completed_at || undefined,
  };
}

function jobToRow(job: Job): any {
  return {
    id: job.id, type: job.type, title: job.title,
    status: job.status, progress: job.progress,
    payload: JSON.stringify(job.payload || {}),
    result: JSON.stringify(job.result ?? null),
    error: job.error || null,
    logs: JSON.stringify(job.logs || []),
    created_at: job.createdAt,
    started_at: job.startedAt || null,
    completed_at: job.completedAt || null,
  };
}
/* ------------------------------------------------------------------ */
/*  Leads                                                               */
/* ------------------------------------------------------------------ */
export function getLeads(): StoredLead[] {
  const rows = getDb().prepare('SELECT * FROM leads ORDER BY updated_at DESC').all();
  return rows.map(rowToLead);
}

export function getLeadById(id: string): StoredLead | undefined {
  const row = getDb().prepare('SELECT * FROM leads WHERE id = ?').get(id) as any;
  return row ? rowToLead(row) : undefined;
}

/**
 * Busca o lead pelo telefone, aceitando as variantes brasileiras com e sem o
 * 9º dígito (o WhatsApp às vezes informa o formato antigo).
 */
export function getLeadByNormalizedPhone(phone: string): StoredLead | undefined {
  const variants = phoneVariants(phone);
  if (variants.length === 0) return undefined;
  const placeholders = variants.map(() => "?").join(",");
  const row = getDb()
    .prepare(`SELECT * FROM leads WHERE normalized_phone IN (${placeholders}) LIMIT 1`)
    .get(...variants) as any;
  if (row) return rowToLead(row);
  // fallback para leads antigos sem normalized_phone preenchido
  return getLeads().find((lead) => lead.phone && variants.includes(normalizePhone(lead.phone)));
}

function mergeDiscoveredLead(existing: StoredLead, incoming: StoredLead): StoredLead {
  const protectedFields = new Set([
    "id", "pipelineStatus", "savedAt", "updatedAt", "lastContactAt", "lastResponseAt",
    "lastContactOutcome", "nextContactAt", "contactAttempts", "doNotContact", "notes", "analysis",
    "siteAudit", "priorityScore", "priorityLevel", "priorityReasons",
  ]);
  const merged = { ...existing } as StoredLead;
  for (const [key, value] of Object.entries(incoming)) {
    if (!protectedFields.has(key) && value !== undefined && value !== null && value !== "") {
      (merged as any)[key] = value;
    }
  }
  return merged;
}

/**
 * Resultado da busca por duplicidade.
 * - `strong`: CNPJ, Google Place ID, telefone normalizado ou domínio do site.
 *   Indicam com alta confiança que é a mesma empresa → pode mesclar sem pedir confirmação.
 * - `weak`: nome + cidade + estado. É apenas um candidato a duplicidade → exige
 *   confirmação humana antes de mesclar (duas empresas distintas podem ter o mesmo nome na mesma cidade).
 */
export interface DuplicateMatch {
  lead: StoredLead;
  matchType: "strong" | "weak";
}

export function findDuplicateMatch(lead: StoredLead): DuplicateMatch | undefined {
  const db = getDb();
  const candidates = getLeadIdentityCandidates(lead);

  for (const candidate of candidates.filter((item) => item.strength === "strong")) {
    const row = db.prepare(
      "SELECT lead_id FROM lead_identities WHERE identity_type = ? AND identity_value = ?"
    ).get(candidate.type, candidate.value) as { lead_id?: string } | undefined;
    if (row?.lead_id) {
      const existing = getLeadById(row.lead_id);
      if (existing) return { lead: existing, matchType: "strong" };
    }
  }

  // Legacy rows may not have identity records yet. Compare their normalized
  // identities once before inserting a new candidate, then backfill records.
  const legacyLeads = getLeads();
  for (const candidate of candidates.filter((item) => item.strength === "strong")) {
    const legacyMatch = legacyLeads.find((existing) =>
      getLeadIdentityCandidates(existing).some((item) => item.type === candidate.type && item.value === candidate.value)
    );
    if (legacyMatch) return { lead: legacyMatch, matchType: "strong" };
  }

  const normalizedName = normalizeText(lead.name);
  const normalizedCity = normalizeText(lead.city);
  const normalizedState = normalizeText(lead.state);
  if (normalizedName && normalizedCity && normalizedState) {
    const row = db.prepare(`
      SELECT * FROM leads
      WHERE normalized_name = ? AND normalized_city = ? AND lower(COALESCE(state, '')) = ?
      ORDER BY updated_at DESC
      LIMIT 1
    `).get(normalizedName, normalizedCity, normalizedState) as any;
    if (row) return { lead: rowToLead(row), matchType: "weak" };

    const legacyMatch = legacyLeads.find((existing) =>
      normalizeText(existing.name) === normalizedName &&
      normalizeText(existing.city) === normalizedCity &&
      normalizeText(existing.state) === normalizedState
    );
    if (legacyMatch) return { lead: legacyMatch, matchType: "weak" };
  }

  for (const candidate of candidates.filter((item) => item.strength === "weak")) {
    const row = db.prepare(
      "SELECT lead_id FROM lead_identities WHERE identity_type = ? AND identity_value = ?"
    ).get(candidate.type, candidate.value) as { lead_id?: string } | undefined;
    if (row?.lead_id) {
      const existing = getLeadById(row.lead_id);
      if (existing) return { lead: existing, matchType: "weak" };
    }
  }
  return undefined;
}

export function findDuplicateLead(lead: StoredLead): StoredLead | undefined {
  return findDuplicateMatch(lead)?.lead;
}

function syncLeadIdentities(lead: StoredLead) {
  const now = new Date().toISOString();
  const insert = getDb().prepare(`
    INSERT OR IGNORE INTO lead_identities (id, lead_id, identity_type, identity_value, created_at)
    VALUES (@id, @leadId, @identityType, @identityValue, @createdAt)
  `);
  for (const candidate of getLeadIdentityCandidates(lead)) {
    insert.run({
      id: `identity_${lead.id}_${candidate.type}_${Math.random().toString(36).slice(2, 8)}`,
      leadId: lead.id,
      identityType: candidate.type,
      identityValue: candidate.value,
      createdAt: now,
    });
  }
}

export function upsertLead(
  lead: StoredLead,
  options: { preserveInteraction?: boolean; skipDedup?: boolean } = {}
): StoredLead {
  const db = getDb();
  const now = new Date().toISOString();
  const existingById = db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id) as any;
  let canonical = lead;

  if (!existingById && !options.skipDedup) {
    const duplicate = findDuplicateLead(lead);
    if (duplicate) canonical = mergeDiscoveredLead(duplicate, lead);
  } else if (existingById && options.preserveInteraction) {
    canonical = mergeDiscoveredLead(rowToLead(existingById), lead);
  }

  canonical.savedAt = canonical.savedAt || now;
  canonical.updatedAt = now;
  const data = { ...leadToRow(canonical), updated_at: now };

  if (existingById || canonical.id !== lead.id) {
    const id = existingById ? lead.id : canonical.id;
    data.id = id;
    db.prepare(`UPDATE leads SET ${Object.keys(data).map((key) => `${key} = @${key}`).join(', ')} WHERE id = @id`).run(data);
  } else {
    db.prepare(`INSERT INTO leads (
      id, name, category, address, neighborhood, city, state, phone, email, cnpj, google_place_id,
      rating, reviews_count, website_status, website_url, instagram_handle, lat, lng,
      opportunity_score, opportunity_level, estimated_value, key_insights, pipeline_status, notes,
      analysis, normalized_name, normalized_city, normalized_phone, last_contact_at, last_response_at,
      last_contact_outcome, next_contact_at, contact_attempts, do_not_contact, saved_at, updated_at,
      brand_snapshot_json, client_profile_json, search_category, whatsapp_status, whatsapp_checked_at, is_test
    ) VALUES (
      @id, @name, @category, @address, @neighborhood, @city, @state, @phone, @email, @cnpj, @google_place_id,
      @rating, @reviews_count, @website_status, @website_url, @instagram_handle, @lat, @lng,
      @opportunity_score, @opportunity_level, @estimated_value, @key_insights, @pipeline_status, @notes,
      @analysis, @normalized_name, @normalized_city, @normalized_phone, @last_contact_at, @last_response_at,
      @last_contact_outcome, @next_contact_at, @contact_attempts, @do_not_contact, @saved_at, @updated_at,
      @brand_snapshot_json, @client_profile_json, @search_category, @whatsapp_status, @whatsapp_checked_at, @is_test
    )`).run(data);
  }

  syncLeadIdentities(canonical);
  eventHub.emit('leads', { id: canonical.id });
  return getLeadById(canonical.id)!;
}

export function deleteLead(id: string) {
  getDb().prepare('DELETE FROM leads WHERE id = ?').run(id);
  eventHub.emit('leads', { id });
}

export function getPipelineSummary() {
  const row = getDb()
    .prepare(`SELECT COUNT(*) AS total,
        SUM(CASE WHEN pipeline_status = 'prospect' THEN 1 ELSE 0 END) AS prospect,
        SUM(CASE WHEN pipeline_status = 'contacted' THEN 1 ELSE 0 END) AS contacted,
        SUM(CASE WHEN pipeline_status = 'negotiating' THEN 1 ELSE 0 END) AS negotiating,
        SUM(CASE WHEN pipeline_status = 'em_desenvolvimento' THEN 1 ELSE 0 END) AS em_desenvolvimento,
        SUM(CASE WHEN pipeline_status = 'closed' THEN 1 ELSE 0 END) AS closed,
        SUM(CASE WHEN pipeline_status = 'declined' THEN 1 ELSE 0 END) AS declined
      FROM leads`)
    .get() as any;

  return {
    totalLeads: row.total,
    byStatus: {
      prospect: row.prospect || 0,
      contacted: row.contacted || 0,
      negotiating: row.negotiating || 0,
      em_desenvolvimento: row.em_desenvolvimento || 0,
      closed: row.closed || 0,
      declined: row.declined || 0,
    },
  };
}

/* ------------------------------------------------------------------ */
/*  Projetos (acompanhamento do desenvolvimento)                       */
/* ------------------------------------------------------------------ */
function parseBriefingJson(value: string | null): Project['briefing'] {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    return parsed as Project['briefing'];
  } catch {
    return undefined;
  }
}

function parseTasksJson(value: string | null): Project['tasks'] {
  if (!value) return undefined;
  try {
    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return undefined;
    return parsed as Project['tasks'];
  } catch {
    return undefined;
  }
}

function rowToProject(row: any): Project {
  return {
    id: row.id,
    leadId: row.lead_id,
    name: row.name,
    type: row.type || "landing_page",
    typeformToken: row.typeform_token || undefined,
    stage: row.stage,
    status: row.status,
    priority: row.priority,
    brief: row.brief || undefined,
    briefing: parseBriefingJson(row.briefing_json),
    tasks: parseTasksJson(row.tasks_json),
    copy: row.copy || undefined,
    designNotes: row.design_notes || undefined,
    wireframeUrl: row.wireframe_url || undefined,
    devNotes: row.dev_notes || undefined,
    reviewNotes: row.review_notes || undefined,
    deployUrl: row.deploy_url || undefined,
    githubRepoUrl: row.github_repo_url || undefined,
    repoOwner: row.repo_owner || undefined,
    repoName: row.repo_name || undefined,
    sitePath: row.site_path || undefined,
    fontDisplay: row.font_display || undefined,
    fontBody: row.font_body || undefined,
    previewUrl: row.preview_url || undefined,
    devStatus: row.dev_status || undefined,
    devMessage: row.dev_message || undefined,
    dueDate: row.due_date || undefined,
    completedAt: row.completed_at || undefined,
    archived: Boolean(row.archived),
    archivedAt: row.archived_at || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    leadName: row.lead_name || undefined,
    leadCity: row.lead_city || undefined,
    leadCategory: row.lead_category || undefined,
  };
}

const PROJECT_COLUMNS =
  'p.id, p.lead_id, p.name, p.type, p.typeform_token, p.stage, p.status, p.priority, p.brief, p.briefing_json, p.tasks_json, p.copy, p.design_notes, p.wireframe_url, p.dev_notes, ' +
  'p.review_notes, p.deploy_url, p.github_repo_url, p.repo_owner, p.repo_name, p.site_path, p.font_display, p.font_body, p.preview_url, p.dev_status, p.dev_message, p.due_date, p.completed_at, p.archived, p.archived_at, p.created_at, p.updated_at, ' +
  'l.name AS lead_name, l.city AS lead_city, l.category AS lead_category';

const PROJECT_SELECT = `SELECT ${PROJECT_COLUMNS} FROM projects p LEFT JOIN leads l ON l.id = p.lead_id`;

export function getProjects(): Project[] {
  const rows = getDb().prepare(`${PROJECT_SELECT} ORDER BY p.created_at DESC`).all() as any[];
  return rows.map(rowToProject);
}

export function getProjectById(id: string): Project | undefined {
  const row = getDb().prepare(`${PROJECT_SELECT} WHERE p.id = ?`).get(id) as any;
  return row ? rowToProject(row) : undefined;
}

export function getProjectsByLead(leadId: string): Project[] {
  const rows = getDb().prepare(`${PROJECT_SELECT} WHERE p.lead_id = ? ORDER BY p.created_at DESC`).all(leadId) as any[];
  return rows.map(rowToProject);
}

export function getProjectByTypeformToken(token: string): Project | undefined {
  const row = getDb().prepare(`${PROJECT_SELECT} WHERE p.typeform_token = ? LIMIT 1`).get(token) as any;
  return row ? rowToProject(row) : undefined;
}

export function upsertProject(project: Project) {
  const data = {
    id: project.id,
    lead_id: project.leadId,
    name: project.name,
    type: project.type || "landing_page",
    typeform_token: project.typeformToken ?? null,
    stage: project.stage,
    status: project.status,
    priority: project.priority,
    brief: project.brief ?? null,
    briefing_json: project.briefing && project.briefing.length > 0 ? JSON.stringify(project.briefing) : null,
    tasks_json: project.tasks && project.tasks.length > 0 ? JSON.stringify(project.tasks) : null,
    copy: project.copy ?? null,
    design_notes: project.designNotes ?? null,
    wireframe_url: project.wireframeUrl ?? null,
    dev_notes: project.devNotes ?? null,
    review_notes: project.reviewNotes ?? null,
    deploy_url: project.deployUrl ?? null,
    github_repo_url: project.githubRepoUrl ?? null,
    repo_owner: project.repoOwner ?? null,
    repo_name: project.repoName ?? null,
    site_path: project.sitePath ?? null,
    font_display: project.fontDisplay ?? null,
    font_body: project.fontBody ?? null,
    preview_url: project.previewUrl ?? null,
    dev_status: project.devStatus ?? null,
    dev_message: project.devMessage ?? null,
    due_date: project.dueDate ?? null,
    completed_at: project.completedAt ?? null,
    archived: project.archived ? 1 : 0,
    archived_at: project.archivedAt ?? null,
    created_at: project.createdAt,
    updated_at: project.updatedAt,
  };

  const existing = getDb().prepare('SELECT id FROM projects WHERE id = ?').get(project.id) as any;
  if (existing) {
    const sets = Object.keys(data).map((k) => `${k} = @${k}`).join(', ');
    getDb().prepare(`UPDATE projects SET ${sets} WHERE id = @id`).run(data);
  } else {
    getDb()
      .prepare(
        `INSERT INTO projects (id, lead_id, name, type, typeform_token, stage, status, priority, brief, briefing_json, tasks_json, copy, design_notes, wireframe_url, dev_notes, review_notes, deploy_url, github_repo_url, repo_owner, repo_name, site_path, font_display, font_body, preview_url, dev_status, dev_message, due_date, completed_at, archived, archived_at, created_at, updated_at)
         VALUES (@id, @lead_id, @name, @type, @typeform_token, @stage, @status, @priority, @brief, @briefing_json, @tasks_json, @copy, @design_notes, @wireframe_url, @dev_notes, @review_notes, @deploy_url, @github_repo_url, @repo_owner, @repo_name, @site_path, @font_display, @font_body, @preview_url, @dev_status, @dev_message, @due_date, @completed_at, @archived, @archived_at, @created_at, @updated_at)`
      )
      .run(data);
  }

  eventHub.emit('projects', { id: project.id });
  return getProjectById(project.id)!;
}

export function deleteProject(id: string) {
  getDb().prepare('DELETE FROM projects WHERE id = ?').run(id);
  eventHub.emit('projects', { id });
}

export function updateLeadPipelineStatus(id: string, status: PipelineStatus): StoredLead | undefined {
  const existing = getLeadById(id);
  if (!existing) return undefined;
  const now = new Date().toISOString();
  getDb()
    .prepare("UPDATE leads SET pipeline_status = ?, updated_at = ? WHERE id = ?")
    .run(status, now, id);
  eventHub.emit("leads", { id });
  return getLeadById(id)!;
}
/* ------------------------------------------------------------------ */
/*  Jobs                                                                */
/* ------------------------------------------------------------------ */
export function getAllJobs(): Job[] {
  const rows = getDb().prepare('SELECT * FROM jobs ORDER BY created_at DESC').all();
  return rows.map(rowToJob);
}

export function getJobById(id: string): Job | undefined {
  const row = getDb().prepare('SELECT * FROM jobs WHERE id = ?').get(id) as any;
  return row ? rowToJob(row) : undefined;
}

export function upsertJob(job: Job) {
  const existing = getDb().prepare('SELECT id FROM jobs WHERE id = ?').get(job.id) as any;
  const data = jobToRow(job);

  if (existing) {
    const sets = Object.keys(data).map((k) => `${k} = @${k}`).join(', ');
    getDb().prepare(`UPDATE jobs SET ${sets} WHERE id = @id`).run(data);
  } else {
    getDb()
      .prepare(`INSERT INTO jobs (id, type, title, status, progress, payload, result, error, logs, created_at, started_at, completed_at)
        VALUES (@id, @type, @title, @status, @progress, @payload, @result, @error, @logs, @created_at, @started_at, @completed_at)`)
      .run(data);
  }

  eventHub.emit('jobs', { id: job.id, status: job.status });
}

export function replaceJobs(jobs: Job[]) {
  const db = getDb();
  const tx = db.transaction(() => {
    db.prepare('DELETE FROM jobs').run();
    const insert = db.prepare(
      `INSERT INTO jobs (id, type, title, status, progress, payload, result, error, logs, created_at, started_at, completed_at)
      VALUES (@id, @type, @title, @status, @progress, @payload, @result, @error, @logs, @created_at, @started_at, @completed_at)`
    );
    for (const job of jobs) insert.run(jobToRow(job));
  });
  tx();
  eventHub.emit('jobs');
}

export function removeFinishedJobs(): number {
  const result = getDb()
    .prepare("DELETE FROM jobs WHERE status IN ('completed', 'failed', 'cancelled')")
    .run();
  eventHub.emit('jobs');
  return result.changes;
}

/* ------------------------------------------------------------------ */
/*  Query helpers (enrichment)                                         */
/* ------------------------------------------------------------------ */
export function searchLeadsByCity(city: string): StoredLead[] {
  const rows = getDb()
    .prepare('SELECT * FROM leads WHERE city LIKE ? ORDER BY opportunity_score DESC')
    .all(`%${city}%`);
  return rows.map(rowToLead);
}

/** Grava o dono/responsável do negócio (a conversa passa a ir para ele). */
export function updateLeadDecisionMaker(
  leadId: string,
  dados: { name?: string; phone: string; source?: string }
): StoredLead | undefined {
  const agora = new Date().toISOString();
  getDb()
    .prepare("UPDATE leads SET dm_name = ?, dm_phone = ?, dm_source = ?, dm_set_at = ?, updated_at = ? WHERE id = ?")
    .run(dados.name || null, dados.phone, dados.source || "manual", agora, agora, leadId);
  return getLeadById(leadId);
}

export function updateLeadEnrichment(
  leadId: string,
  data: Partial<Pick<StoredLead, 'email' | 'cnpj' | 'instagramHandle' | 'websiteUrl' | 'phone'>>
) {
  const sets: string[] = [];
  const params: any = { id: leadId };

  if (data.email !== undefined) { sets.push('email = @email'); params.email = data.email; }
  if (data.cnpj !== undefined) { sets.push('cnpj = @cnpj'); params.cnpj = data.cnpj; }
  if (data.instagramHandle !== undefined) { sets.push('instagram_handle = @instagramHandle'); params.instagramHandle = data.instagramHandle; }
  if (data.websiteUrl !== undefined) { sets.push('website_url = @websiteUrl'); params.websiteUrl = data.websiteUrl; }
  if (data.phone !== undefined) { sets.push('phone = @phone'); params.phone = data.phone; }

  if (sets.length === 0) return;
  sets.push('updated_at = @updated_at');
  params.updated_at = new Date().toISOString();

  getDb().prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = @id`).run(params);
  eventHub.emit('leads', { id: leadId });
}

export function updateLeadAnalysis(leadId: string, analysis: any) {
  getDb()
    .prepare('UPDATE leads SET analysis = @analysis, updated_at = @updated_at WHERE id = @id')
    .run({ id: leadId, analysis: JSON.stringify(analysis), updated_at: new Date().toISOString() });
  eventHub.emit('leads', { id: leadId });
}

/** Persiste a identidade visual captada em perfis públicos (ou null para limpar). */
/** Grava (ou limpa) a ficha do cliente usada na primeira versão do site. */
export function setLeadClientProfile(leadId: string, profile: ClientProfile | null) {
  getDb()
    .prepare('UPDATE leads SET client_profile_json = @profile, updated_at = @updated_at WHERE id = @id')
    .run({
      id: leadId,
      profile: profile ? JSON.stringify(profile) : null,
      updated_at: new Date().toISOString(),
    });
  eventHub.emit('leads', { id: leadId });
}

export function setLeadBrandSnapshot(leadId: string, snapshot: BrandSnapshot | null) {
  getDb()
    .prepare('UPDATE leads SET brand_snapshot_json = @snapshot, updated_at = @updated_at WHERE id = @id')
    .run({
      id: leadId,
      snapshot: snapshot ? JSON.stringify(snapshot) : null,
      updated_at: new Date().toISOString(),
    });
  eventHub.emit('leads', { id: leadId });
}

/** Persiste o resultado da auditoria técnica do site do lead. */
export function updateLeadSiteAudit(leadId: string, audit: SiteAudit | null): void {
  getDb()
    .prepare('UPDATE leads SET site_audit_json = @audit, updated_at = @updated_at WHERE id = @id')
    .run({
      id: leadId,
      audit: audit ? JSON.stringify(audit) : null,
      updated_at: new Date().toISOString(),
    });
  eventHub.emit('leads', { id: leadId });
}

/** Persiste a prioridade comercial calculada (score + motivos). */
/** Corrige o status de presença digital (backfill/classificação pela URL). */
export function updateLeadWebsiteStatus(leadId: string, status: WebsiteStatus): void {
  getDb()
    .prepare('UPDATE leads SET website_status = @status, updated_at = @updatedAt WHERE id = @id')
    .run({ id: leadId, status, updatedAt: new Date().toISOString() });
  eventHub.emit('leads', { id: leadId });
}

export function updateLeadPriority(leadId: string, priority: LeadPriority): void {
  getDb()
    .prepare(`UPDATE leads SET
      priority_score = @score,
      priority_level = @level,
      priority_reasons = @reasons,
      updated_at = @updated_at
      WHERE id = @id`)
    .run({
      id: leadId,
      score: priority.score,
      level: priority.level,
      reasons: JSON.stringify(priority.reasons),
      updated_at: new Date().toISOString(),
    });
  eventHub.emit('leads', { id: leadId });
}

/* ------------------------------------------------------------------ */
/*  Communications (contact dispatch log)                              */
/* ------------------------------------------------------------------ */
export interface Communication {
  id: string;
  leadId: string;
  channel: string;
  direction: string;
  status: 'pending' | 'sent' | 'delivered' | 'read' | 'failed';
  subject?: string;
  toAddress?: string;
  message?: string;
  sentAt?: string;
  /** ID da mensagem no provedor (wamid/id do gateway) — casa o ACK de entrega. */
  externalId?: string;
  /** Gancho comercial usado na abordagem (código do defeito, "sem_site", "generico"...). */
  hook?: string;
  /** Intenção classificada (inbound): interesse | preco | recusa | ocupado | outro. */
  intent?: string;
  /** De onde veio a classificação: regra (regex) ou IA. */
  intentSource?: "regex" | "ia";
  /** 0–1: confiança da classificação. */
  intentConfidence?: number;
  /** Motivo do envio ter falhado (mensagem do gateway ou da política). */
  errorDetail?: string;
  createdAt: string;
}

/** Comunicação enrichida com os dados do lead — usada pelo inbox do agente. */
export interface CommunicationWithLead extends Communication {
  leadName?: string;
  leadPhone?: string;
  leadPipelineStatus?: string;
  /** true quando a última mensagem do lead foi recebida e não respondida. */
  awaitingReply?: boolean;
}

export function recordCommunication(input: {
  leadId: string;
  channel: string;
  direction?: string;
  status?: Communication['status'];
  subject?: string;
  toAddress?: string;
  message: string;
  sentAt?: string;
  /** Data da mensagem. Padrão: agora. Existe para importar/reconstruir histórico. */
  createdAt?: string;
  externalId?: string;
  hook?: string;
  /** Motivo da falha, quando `status: 'failed'`. */
  errorDetail?: string;
}): string {
  const id = `comm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  getDb()
    .prepare(`INSERT INTO communications
      (id, lead_id, channel, direction, status, subject, to_address, message, sent_at, created_at, external_id, hook, error_detail)
      VALUES (@id, @leadId, @channel, @direction, @status, @subject, @toAddress, @message, @sentAt, @createdAt, @externalId, @hook, @errorDetail)`)
    .run({
      id,
      leadId: input.leadId,
      channel: input.channel,
      direction: input.direction || 'outbound',
      status: input.status || 'pending',
      subject: input.subject || null,
      toAddress: input.toAddress || null,
      message: input.message,
      sentAt: input.sentAt || (input.status === 'sent' ? now : null),
      createdAt: input.createdAt || now,
      externalId: input.externalId || null,
      hook: input.hook || null,
      errorDetail: input.errorDetail || null,
    });
  eventHub.emit('communications', { id, leadId: input.leadId });
  return id;
}

/**
 * Atualiza o texto de uma comunicação já registrada (edição de mensagem no
 * WhatsApp). Retorna o id atualizado ou null se não encontrar.
 */
export function updateCommunicationMessage(externalId: string, message: string): string | null {
  const row = getDb().prepare('SELECT id FROM communications WHERE external_id = ? LIMIT 1').get(externalId) as any;
  if (!row) return null;
  getDb().prepare('UPDATE communications SET message = @message WHERE id = @id').run({ id: row.id, message });
  eventHub.emit('communications', { id: row.id });
  return row.id;
}

const STATUS_RANK: Record<string, number> = { pending: 0, sent: 1, delivered: 2, read: 3 };

/**
 * Aplica o ACK do provedor. ACK fora de ordem (ex.: "read" chegando antes de
 * "delivered") não regride o status; falha sempre sobrescreve.
 */
export function updateCommunicationStatusByExternalId(
  externalId: string,
  status: Communication['status']
): string | null {
  const row = getDb()
    .prepare('SELECT id, status FROM communications WHERE external_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(externalId) as any;
  if (!row) return null;
  if (status !== 'failed' && (STATUS_RANK[status] ?? 0) <= (STATUS_RANK[row.status] ?? 0)) return row.id;
  getDb()
    .prepare('UPDATE communications SET status = @status, sent_at = COALESCE(sent_at, @sentAt) WHERE id = @id')
    .run({ id: row.id, status, sentAt: new Date().toISOString() });
  eventHub.emit('communications', { id: row.id });
  return row.id;
}

/** Busca a comunicação pelo id do provedor (usada na reconciliação de inbound). */
export function getCommunicationByExternalId(externalId: string): Communication | null {
  const row = getDb()
    .prepare('SELECT * FROM communications WHERE external_id = ? ORDER BY created_at DESC LIMIT 1')
    .get(externalId) as any;
  return row ? rowToCommunication(row) : null;
}

function rowToCommunication(row: any): Communication {
  return {
    id: row.id,
    leadId: row.lead_id,
    channel: row.channel,
    direction: row.direction,
    status: row.status,
    subject: row.subject || undefined,
    toAddress: row.to_address || undefined,
    message: row.message || undefined,
    sentAt: row.sent_at || undefined,
    externalId: row.external_id || undefined,
    hook: row.hook || undefined,
    intent: row.intent || undefined,
    intentSource: (row.intent_source as "regex" | "ia" | null) || undefined,
    intentConfidence: row.intent_confidence ?? undefined,
    errorDetail: row.error_detail || undefined,
    createdAt: row.created_at,
  };
}

export function getCommunications(): Communication[] {
  const rows = getDb().prepare('SELECT * FROM communications ORDER BY created_at DESC, rowid DESC').all() as any[];
  return rows.map(rowToCommunication);
}

export function getCommunicationsByLead(leadId: string): Communication[] {
  const rows = getDb().prepare('SELECT * FROM communications WHERE lead_id = ? ORDER BY created_at DESC, rowid DESC').all(leadId) as any[];
  return rows.map(rowToCommunication);
}

export function getCommunicationById(id: string): Communication | undefined {
  const row = getDb().prepare('SELECT * FROM communications WHERE id = ?').get(id) as any;
  return row ? rowToCommunication(row) : undefined;
}

/** Grava a intenção classificada na comunicação recebida (auditoria). */
export function setCommunicationIntent(
  communicationId: string,
  decision: { intent: string; source: "regex" | "ia"; confidence: number }
): void {
  if (!communicationId) return;
  getDb()
    .prepare("UPDATE communications SET intent = @intent, intent_source = @source, intent_confidence = @confidence WHERE id = @id")
    .run({
      id: communicationId,
      intent: decision.intent,
      source: decision.source,
      confidence: decision.confidence,
    });
  eventHub.emit('communications', { id: communicationId });
}

function rowToCommunicationWithLead(row: any): CommunicationWithLead {
  return {
    id: row.id,
    leadId: row.lead_id,
    channel: row.channel,
    direction: row.direction,
    status: row.status,
    subject: row.subject || undefined,
    toAddress: row.to_address || undefined,
    message: row.message || undefined,
    sentAt: row.sent_at || undefined,
    externalId: row.external_id || undefined,
    hook: row.hook || undefined,
    intent: row.intent || undefined,
    intentSource: (row.intent_source as "regex" | "ia" | null) || undefined,
    intentConfidence: row.intent_confidence ?? undefined,
    createdAt: row.created_at,
    leadName: row.lead_name || undefined,
    leadPhone: row.lead_phone || undefined,
    leadPipelineStatus: row.lead_pipeline_status || undefined,
    awaitingReply: Boolean(row.awaiting_reply),
  };
}

/**
 * Histórico de comunicações com dados do lead (últimas primeiro).
 *
 * `direction` filtra "inbound" (recebidas) ou "outbound" (enviadas).
 * `awaitingReply` marca as mensagens recebidas cujo lead ainda não recebeu
 * resposta — é o que o agente usa para montar a fila de respostas.
 */
export function getRecentCommunications(options: {
  leadId?: string;
  direction?: "inbound" | "outbound";
  channel?: string;
  limit?: number;
} = {}): CommunicationWithLead[] {
  const limit = Math.min(Math.max(Number(options.limit || 50), 1), 500);
  const where: string[] = [];
  const params: Record<string, any> = { limit };

  if (options.leadId) {
    where.push("c.lead_id = @leadId");
    params.leadId = options.leadId;
  }
  if (options.direction) {
    where.push("c.direction = @direction");
    params.direction = options.direction;
  }
  if (options.channel) {
    where.push("c.channel = @channel");
    params.channel = options.channel;
  }

  const rows = getDb()
    .prepare(`
      SELECT c.*, l.name AS lead_name, l.phone AS lead_phone, l.pipeline_status AS lead_pipeline_status,
        CASE WHEN c.direction = 'inbound' AND NOT EXISTS (
          SELECT 1 FROM communications o
          WHERE o.lead_id = c.lead_id AND o.direction = 'outbound'
            AND (o.created_at > c.created_at OR (o.created_at = c.created_at AND o.rowid > c.rowid))
        ) THEN 1 ELSE 0 END AS awaiting_reply
      FROM communications c
      LEFT JOIN leads l ON l.id = c.lead_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY c.created_at DESC, c.rowid DESC
      LIMIT @limit
    `)
    .all(params) as any[];

  return rows.map(rowToCommunicationWithLead);
}

/** Mensagens recebidas aguardando resposta do agente. */
export function getIncomingInbox(options: { limit?: number; onlyAwaitingReply?: boolean } = {}): CommunicationWithLead[] {
  const items = getRecentCommunications({ direction: "inbound", limit: options.limit ?? 50 });
  return options.onlyAwaitingReply === false ? items : items.filter((item) => item.awaitingReply);
}

/* ------------------------------------------------------------------ */
/*  Sales interactions and follow-up history                           */
/* ------------------------------------------------------------------ */
function rowToInteraction(row: any): LeadInteraction {
  return {
    id: row.id,
    leadId: row.lead_id,
    type: row.type,
    channel: row.channel || undefined,
    deliveryStatus: row.delivery_status,
    outcome: row.outcome,
    message: row.message || undefined,
    occurredAt: row.occurred_at,
    respondedAt: row.responded_at || undefined,
    nextContactAt: row.next_contact_at || undefined,
    notes: row.notes || undefined,
    communicationId: row.communication_id || undefined,
    createdAt: row.created_at,
  };
}

export function createInteraction(input: Omit<LeadInteraction, "id" | "createdAt"> & { id?: string }): LeadInteraction {
  const interaction: LeadInteraction = {
    ...input,
    id: input.id || `int_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
  };
  getDb().prepare(`
    INSERT INTO interactions (
      id, lead_id, type, channel, delivery_status, outcome, message, occurred_at,
      responded_at, next_contact_at, notes, communication_id, created_at
    ) VALUES (
      @id, @leadId, @type, @channel, @deliveryStatus, @outcome, @message, @occurredAt,
      @respondedAt, @nextContactAt, @notes, @communicationId, @createdAt
    )
  `).run({
    ...interaction,
    channel: interaction.channel || null,
    message: interaction.message || null,
    respondedAt: interaction.respondedAt || null,
    nextContactAt: interaction.nextContactAt || null,
    notes: interaction.notes || null,
    communicationId: interaction.communicationId || null,
  });
  eventHub.emit('interactions', { id: interaction.id, leadId: interaction.leadId });
  return interaction;
}

export function getInteractionById(id: string): LeadInteraction | undefined {
  const row = getDb().prepare('SELECT * FROM interactions WHERE id = ?').get(id) as any;
  return row ? rowToInteraction(row) : undefined;
}

export function getInteractionsByLead(leadId: string): LeadInteraction[] {
  const rows = getDb().prepare('SELECT * FROM interactions WHERE lead_id = ? ORDER BY occurred_at DESC').all(leadId) as any[];
  return rows.map(rowToInteraction);
}

/** Todas as interações (usado pelas métricas de funil). */
export function getAllInteractions(): LeadInteraction[] {
  const rows = getDb().prepare('SELECT * FROM interactions ORDER BY occurred_at DESC').all() as any[];
  return rows.map(rowToInteraction);
}

export function getDueFollowUps(now = new Date().toISOString()): Array<LeadInteraction & { lead: StoredLead }> {
  const rows = getDb().prepare(`
    SELECT i.*
    FROM interactions i
    JOIN leads l ON l.id = i.lead_id
    WHERE i.next_contact_at IS NOT NULL
      AND i.next_contact_at <= ?
      AND l.do_not_contact = 0
      AND NOT EXISTS (
        SELECT 1 FROM interactions newer
        WHERE newer.lead_id = i.lead_id
          AND newer.occurred_at > i.occurred_at
      )
    ORDER BY i.next_contact_at ASC
  `).all(now) as any[];
  return rows.flatMap((row) => {
    const lead = getLeadById(row.lead_id);
    return lead ? [{ ...rowToInteraction(row), lead }] : [];
  });
}

export function updateInteraction(id: string, patch: Partial<Pick<LeadInteraction, "deliveryStatus" | "outcome" | "respondedAt" | "nextContactAt" | "notes">>): LeadInteraction | undefined {
  const existing = getInteractionById(id);
  if (!existing) return undefined;
  const updated = { ...existing, ...patch };
  getDb().prepare(`
    UPDATE interactions SET
      delivery_status = @deliveryStatus,
      outcome = @outcome,
      responded_at = @respondedAt,
      next_contact_at = @nextContactAt,
      notes = @notes
    WHERE id = @id
  `).run({
    id,
    deliveryStatus: updated.deliveryStatus,
    outcome: updated.outcome,
    respondedAt: updated.respondedAt || null,
    nextContactAt: updated.nextContactAt || null,
    notes: updated.notes || null,
  });
  eventHub.emit('interactions', { id, leadId: updated.leadId });
  return getInteractionById(id);
}

/* ------------------------------------------------------------------ */
/*  Schedules (prospecção periódica)                                   */
/* ------------------------------------------------------------------ */

function rowToSchedule(row: any): Schedule {
  return {
    id: row.id,
    name: row.name,
    cron: row.cron,
    jobType: row.job_type,
    payload: row.payload ? JSON.parse(row.payload) : {},
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at || undefined,
    nextRunAt: row.next_run_at || undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function scheduleToRow(s: Schedule): any {
  return {
    id: s.id,
    name: s.name,
    cron: s.cron,
    job_type: s.jobType,
    payload: JSON.stringify(s.payload || {}),
    enabled: s.enabled ? 1 : 0,
    last_run_at: s.lastRunAt || null,
    next_run_at: s.nextRunAt || null,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  };
}

export function getSchedules(): Schedule[] {
  const rows = getDb().prepare('SELECT * FROM schedules ORDER BY created_at DESC').all() as any[];
  return rows.map(rowToSchedule);
}

export function getScheduleById(id: string): Schedule | undefined {
  const row = getDb().prepare('SELECT * FROM schedules WHERE id = ?').get(id) as any;
  return row ? rowToSchedule(row) : undefined;
}

export function upsertSchedule(s: Schedule): Schedule {
  const now = new Date().toISOString();
  s.updatedAt = now;
  const existing = getDb().prepare('SELECT id FROM schedules WHERE id = ?').get(s.id) as any;
  const data = { ...scheduleToRow(s), updated_at: now };

  if (existing) {
    const cols = Object.keys(data).map((k) => `${k} = @${k}`).join(', ');
    getDb().prepare(`UPDATE schedules SET ${cols} WHERE id = @id`).run(data);
  } else {
    s.createdAt = s.createdAt || now;
    getDb()
      .prepare(`INSERT INTO schedules (id, name, cron, job_type, payload, enabled, last_run_at, next_run_at, created_at, updated_at)
        VALUES (@id, @name, @cron, @job_type, @payload, @enabled, @last_run_at, @next_run_at, @created_at, @updated_at)`)
      .run(scheduleToRow(s));
  }

  eventHub.emit('schedules', { id: s.id });
  return s;
}

export function deleteSchedule(id: string): boolean {
  const result = getDb().prepare('DELETE FROM schedules WHERE id = ?').run(id);
  eventHub.emit('schedules', { id });
  return result.changes > 0;
}

/* ------------------------------------------------------------------ */
/*  app_settings — configurações de runtime persistidas                */
/* ------------------------------------------------------------------ */

/** Lê um valor de configuração persistido (null se ausente). */
export function getSetting(key: string): string | null {
  const row = getDb().prepare("SELECT value FROM app_settings WHERE key = ?").get(key) as any;
  return row?.value ?? null;
}

/** Grava (upsert) um valor de configuração persistido. */
export function setSetting(key: string, value: string): void {
  getDb()
    .prepare(`INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
    .run(key, value, new Date().toISOString());
}

/**
 * Marca que o lead respondeu (last_response_at = agora) — usado pelo
 * webhook de WhatsApp para "esquentar" leads frios.
 */
export function updateLeadResponse(leadId: string): void {
  getDb()
    .prepare("UPDATE leads SET last_response_at = @now, updated_at = @now WHERE id = @id")
    .run({ now: new Date().toISOString(), id: leadId });
}

/** Atualiza o estágio do pipeline buscando o lead por telefone normalizado (usa índice normalized_phone). */
export function updateLeadStatusByPhone(normalizedPhone: string, status: PipelineStatus): boolean {
  const variants = phoneVariants(normalizedPhone);
  const marks = variants.map(() => "?").join(",");
  const row = variants.length
    ? (getDb().prepare(`SELECT id FROM leads WHERE normalized_phone IN (${marks}) LIMIT 1`).get(...variants) as any)
    : null;
  if (!row) {
    // fallback legacy sem normalized_phone preenchido
    const lead = getLeads().find((l) => l.phone && variants.includes(normalizePhone(l.phone)));
    if (!lead) return false;
    const r = getDb().prepare("UPDATE leads SET pipeline_status = @status, updated_at = @now WHERE id = @id").run({ status, now: new Date().toISOString(), id: lead.id });
    return r.changes > 0;
  }
  const result = getDb()
    .prepare("UPDATE leads SET pipeline_status = @status, updated_at = @now WHERE id = @id")
    .run({ status, now: new Date().toISOString(), id: row.id });
  return result.changes > 0;
}

/**
 * Bloqueia recontatos do lead (LGPD/opt-out) buscando por telefone normalizado.
 * Retorna o lead atualizado ou null se não encontrado.
 */
export function setDoNotContactByPhone(normalizedPhone: string, blocked = true): StoredLead | null {
  const variants = phoneVariants(normalizedPhone);
  const marks = variants.map(() => "?").join(",");
  const row = variants.length
    ? (getDb().prepare(`SELECT * FROM leads WHERE normalized_phone IN (${marks}) LIMIT 1`).get(...variants) as any)
    : null;
  if (row) {
    getDb()
      .prepare("UPDATE leads SET do_not_contact = @blocked, updated_at = @now WHERE id = @id")
      .run({ blocked: blocked ? 1 : 0, now: new Date().toISOString(), id: row.id });
    const lead = rowToLead(row);
    return { ...lead, doNotContact: blocked };
  }
  // fallback legacy
  const lead = getLeads().find((l) => l.phone && variants.includes(normalizePhone(l.phone)));
  if (!lead) return null;
  getDb()
    .prepare("UPDATE leads SET do_not_contact = @blocked, updated_at = @now WHERE id = @id")
    .run({ blocked: blocked ? 1 : 0, now: new Date().toISOString(), id: lead.id });
  return { ...lead, doNotContact: blocked };
}

/* ------------------------------------------------------------------ */
/*  Leads frios — contactados sem resposta há N+ dias                  */
/* ------------------------------------------------------------------ */

/**
 * Leads em 'contacted' (ou 'negotiating') cujo último contato foi há mais de
 * `minDays` dias, sem resposta registrada e não marcados como não-contatar.
 * Ordenado pelos mais frios primeiro. Usado pelo job cold_leads_review.
 */
export function getColdLeads(minDays = 14, limit = 50): Array<StoredLead & { daysSinceContact: number }> {
  const cutoff = new Date(Date.now() - minDays * 86400000).toISOString();
  const rows = getDb().prepare(`
    SELECT * FROM leads
    WHERE pipeline_status IN ('contacted', 'negotiating')
      AND do_not_contact = 0
      AND last_contact_at IS NOT NULL
      AND last_contact_at <= ?
      AND (last_response_at IS NULL OR last_response_at < last_contact_at)
    ORDER BY last_contact_at ASC
    LIMIT ?
  `).all(cutoff, Math.max(1, Math.floor(limit))) as any[];
  const now = Date.now();
  return rows.map((row) => {
    const lead = rowToLead(row);
    const days = Math.floor((now - new Date(row.last_contact_at).getTime()) / 86400000);
    return { ...lead, daysSinceContact: Number.isFinite(days) ? days : 0 };
  });
}

/**
 * Guardrail de autonomia: quantidade de Landing Pages criadas hoje.
 * Usado para impor o limite máximo de LPs/dia do agendamento autônomo.
 */
export function countLandingPagesCreatedToday(): number {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const row = getDb()
    .prepare('SELECT COUNT(*) AS c FROM landing_pages WHERE created_at >= ?')
    .get(startOfDay.toISOString()) as any;
  return row?.c || 0;
}

/* ------------------------------------------------------------------ */
/*  Cidades (base IBGE) — fila de rotação round-robin                  */
/* ------------------------------------------------------------------ */

function rowToCity(row: any): City {
  return {
    ibgeCode: row.ibge_code,
    name: row.name,
    uf: row.uf,
    latitude: row.latitude ?? undefined,
    longitude: row.longitude ?? undefined,
    population: row.population,
    pibPerCapita: row.pib_per_capita ?? 0,
    marketTier: (row.market_tier || 'C') as City['marketTier'],
    status: row.status,
    lastSearchedAt: row.last_searched_at || null,
    searchCount: row.search_count,
    enabled: Boolean(row.enabled),
  };
}

export function getCities(filter?: { uf?: string; minPopulation?: number; maxPopulation?: number; enabledOnly?: boolean; limit?: number }): City[] {
  const clauses: string[] = [];
  const params: any = {};
  if (filter?.enabledOnly) clauses.push('enabled = 1');
  if (filter?.uf) {
    clauses.push('uf = @uf');
    params.uf = filter.uf.toUpperCase();
  }
  if (filter?.minPopulation != null) {
    clauses.push('population >= @minPop');
    params.minPop = filter.minPopulation;
  }
  if (filter?.maxPopulation != null) {
    clauses.push('population <= @maxPop');
    params.maxPop = filter.maxPopulation;
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = filter?.limit ? `LIMIT ${Math.floor(filter.limit)}` : '';
  const rows = getDb()
    .prepare(`SELECT * FROM cities ${where} ORDER BY uf, name ${limit}`)
    .all(params) as any[];
  return rows.map(rowToCity);
}

export function getCityByCode(ibgeCode: string): City | undefined {
  const row = getDb().prepare('SELECT * FROM cities WHERE ibge_code = ?').get(ibgeCode) as any;
  return row ? rowToCity(row) : undefined;
}

/**
 * Round-robin: pega as N cidades habilitadas há mais tempo sem buscar.
 * Cidades nunca buscadas (last_searched_at NULL) entram primeiro.
 */
export function pickNextCities(n: number, filter?: { uf?: string; minPopulation?: number; maxPopulation?: number }): City[] {
  const clauses = ['enabled = 1'];
  const params: any = {};
  if (filter?.uf) {
    clauses.push('uf = @uf');
    params.uf = filter.uf.toUpperCase();
  }
  if (filter?.minPopulation != null) {
    clauses.push('population >= @minPop');
    params.minPop = filter.minPopulation;
  }
  if (filter?.maxPopulation != null) {
    clauses.push('population <= @maxPop');
    params.maxPop = filter.maxPopulation;
  }
  const rows = getDb()
    .prepare(
      `SELECT * FROM cities WHERE ${clauses.join(' AND ')}
       ORDER BY last_searched_at IS NOT NULL, last_searched_at ASC, population DESC
       LIMIT @n`
    )
    .all({ ...params, n: Math.max(1, Math.floor(n)) }) as any[];
  return rows.map(rowToCity);
}

/** Quantas tentativas de envio falharam para este lead (para parar de insistir). */
export function countFailedCommunications(leadId: string): number {
  try {
    const row = getDb()
      .prepare("SELECT COUNT(*) AS total FROM communications WHERE lead_id = ? AND status = 'failed'")
      .get(leadId) as any;
    return Number(row?.total || 0);
  } catch {
    return 0;
  }
}

/** Marca que uma cidade acabou de entrar numa busca de prospecção. */
export function markCitySearched(ibgeCode: string): void {
  getDb()
    .prepare(
      `UPDATE cities
       SET last_searched_at = @now, search_count = search_count + 1, status = 'done'
       WHERE ibge_code = @code`
    )
    .run({ now: new Date().toISOString(), code: ibgeCode });
}

export function updateCity(ibgeCode: string, patch: { enabled?: boolean; status?: City['status'] }): City | undefined {
  const updates: string[] = [];
  const params: any = { code: ibgeCode };
  if (patch.enabled !== undefined) {
    updates.push('enabled = @enabled');
    params.enabled = patch.enabled ? 1 : 0;
  }
  if (patch.status !== undefined) {
    updates.push('status = @status');
    params.status = patch.status;
  }
  if (updates.length > 0) {
    getDb().prepare(`UPDATE cities SET ${updates.join(', ')} WHERE ibge_code = @code`).run(params);
  }
  return getCityByCode(ibgeCode);
}

/**
 * Importa a base IBGE (server/data/cities_ibge.csv) para a tabela cities.
 * Idempotente (INSERT OR IGNORE) — não reseta status/rotação já existentes.
 * Retorna o total de cidades na tabela após o import.
 */
export function importIbgeCities(csvPath?: string): number {
  const resolved = csvPath || path.join(process.cwd(), 'server', 'data', 'cities_ibge.csv');
  if (!fs.existsSync(resolved)) {
    throw new Error(`CSV do IBGE não encontrado em ${resolved}.`);
  }
  const db = getDb();
  const content = fs.readFileSync(resolved, 'utf-8');
  const lines = content.split(/\r?\n/).filter((l) => l.trim());
  const insert = db.prepare(
    `INSERT OR IGNORE INTO cities (ibge_code, name, uf, latitude, longitude, population, pib_per_capita)
     VALUES (@code, @name, @uf, @lat, @lng, @pop, @pib)`
  );
  const tx = db.transaction((rows: string[]) => {
    for (const line of rows) {
      const [code, name, uf, lat, lng, pop, pib] = line.split(',');
      if (!code || !name || !uf) continue;
      insert.run({
        code,
        name,
        uf,
        lat: lat ? Number(lat) : null,
        lng: lng ? Number(lng) : null,
        pop: Number(pop) || 0,
        pib: Number(pib) || 0,
      });
    }
  });
  tx(lines.slice(1)); // pula header
  const row = db.prepare('SELECT COUNT(*) AS c FROM cities').get() as any;
  return row?.c || 0;
}


/**
 * Regiões administrativas do DF na fila de cidades.
 *
 * O IBGE só tem UM município no DF (Brasília, 2,8 mi) — e o teto de população da rotação
 * cortava justamente ele. Buscar "Brasília" devolve resultado genérico; buscar pela região
 * (Taguatinga, Águas Claras, Guará...) devolve o comércio do bairro, que é o que interessa.
 * Códigos sintéticos ("DFRA01") só para servir de chave: não são códigos IBGE.
 */
const DF_REGIOES: Array<{ nome: string; populacao: number; lat: number; lng: number }> = [
  { nome: 'Ceilândia', populacao: 398000, lat: -15.8167, lng: -48.1000 },
  { nome: 'Taguatinga', populacao: 222000, lat: -15.8333, lng: -48.0500 },
  { nome: 'Samambaia', populacao: 218000, lat: -15.8833, lng: -48.0833 },
  { nome: 'Planaltina', populacao: 180000, lat: -15.6167, lng: -47.6500 },
  { nome: 'Águas Claras', populacao: 152000, lat: -15.8389, lng: -48.0267 },
  { nome: 'Recanto das Emas', populacao: 150000, lat: -15.9000, lng: -48.0667 },
  { nome: 'Guará', populacao: 130000, lat: -15.8167, lng: -47.9833 },
  { nome: 'Gama', populacao: 130000, lat: -16.0167, lng: -48.0667 },
  { nome: 'Santa Maria', populacao: 125000, lat: -16.0167, lng: -47.9667 },
  { nome: 'São Sebastião', populacao: 110000, lat: -15.9000, lng: -47.7833 },
  { nome: 'Asa Sul', populacao: 100000, lat: -15.8167, lng: -47.9167 },
  { nome: 'Asa Norte', populacao: 90000, lat: -15.7500, lng: -47.8833 },
  { nome: 'Vicente Pires', populacao: 75000, lat: -15.8000, lng: -48.0333 },
  { nome: 'Sobradinho', populacao: 70000, lat: -15.6500, lng: -47.8333 },
  { nome: 'Itapoã', populacao: 70000, lat: -15.7167, lng: -47.7667 },
  { nome: 'Riacho Fundo', populacao: 60000, lat: -15.8833, lng: -48.0000 },
  { nome: 'Sudoeste/Octogonal', populacao: 55000, lat: -15.8000, lng: -47.9333 },
  { nome: 'Jardim Botânico', populacao: 45000, lat: -15.8667, lng: -47.7667 },
  { nome: 'Estrutural', populacao: 40000, lat: -15.7833, lng: -47.9833 },
  { nome: 'Park Way', populacao: 35000, lat: -15.9167, lng: -47.9833 },
];

/** Garante as regiões administrativas do DF na fila (idempotente). */
export function ensureDfRegions(): number {
  const db = getDb();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO cities (ibge_code, name, uf, latitude, longitude, population, pib_per_capita, market_tier)
     VALUES (@code, @name, 'DF', @lat, @lng, @pop, 0, 'A')`
  );
  const tx = db.transaction(() => {
    DF_REGIOES.forEach((r, i) => {
      insert.run({
        code: `DFRA${String(i + 1).padStart(2, '0')}`,
        name: r.nome,
        lat: r.lat,
        lng: r.lng,
        pop: r.populacao,
      });
    });
  });
  tx();
  const row = db.prepare("SELECT COUNT(*) AS c FROM cities WHERE uf = 'DF'").get() as any;
  return row?.c || 0;
}

/** Garante que a base IBGE está carregada (import único na primeira execução). */
export function ensureCitiesLoaded(): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) AS c FROM cities').get() as any;
  if ((row?.c || 0) > 0) {
    garantirRegioesDf();
    return row.c;
  }
  try {
    const total = importIbgeCities();
    if (total > 0) recomputeMarketTiers();
    garantirRegioesDf();
    return total;
  } catch (err: any) {
    console.warn('Não foi possível carregar a base IBGE de cidades:', err?.message || err);
    return 0;
  }
}

/**
 * Semeia as regiões do DF depois do import.
 *
 * Chamar isto ANTES do import quebrava tudo: 20 regiões deixavam a tabela "não vazia" e a
 * base IBGE (5.571 cidades) nunca era importada — a rotação ficava só com o DF.
 */
function garantirRegioesDf(): void {
  try {
    ensureDfRegions();
  } catch (err: any) {
    console.warn('Não foi possível semear as regiões do DF:', err?.message || err);
  }
}

/* ------------------------------------------------------------------ */
/*  Tier de mercado — capacidade de pagamento por município            */
/* ------------------------------------------------------------------ */

export type MarketTier = "A" | "B" | "C" | "D";

/**
 * Multiplicador de ticket por tier, derivado do PIB per capita do município.
 * A ≥ R$80k, B ≥ R$45k, C ≥ R$25k, D < R$25k.
 */
export const TIER_MULTIPLIERS: Record<MarketTier, number> = { A: 1.6, B: 1.3, C: 1.0, D: 0.8 };

export function tierFromPibPerCapita(pibPerCapita: number): MarketTier {
  if (pibPerCapita >= 80000) return "A";
  if (pibPerCapita >= 45000) return "B";
  if (pibPerCapita >= 25000) return "C";
  return "D";
}

export function ticketMultiplierForTier(tier: MarketTier): number {
  return TIER_MULTIPLIERS[tier] ?? 1.0;
}

/**
 * Recalcula o tier de todos os municípios a partir do PIB per capita.
 * Chamado após o import do CSV. Retorna contagem por tier.
 */
export function recomputeMarketTiers(): Record<MarketTier, number> {
  const db = getDb();
  db.exec(`
    UPDATE cities SET market_tier = CASE
      WHEN pib_per_capita >= 80000 THEN 'A'
      WHEN pib_per_capita >= 45000 THEN 'B'
      WHEN pib_per_capita >= 25000 THEN 'C'
      ELSE 'D'
    END
  `);
  const rows = db.prepare("SELECT market_tier AS t, COUNT(*) AS c FROM cities GROUP BY market_tier").all() as any[];
  const result: Record<MarketTier, number> = { A: 0, B: 0, C: 0, D: 0 };
  for (const r of rows) result[r.t as MarketTier] = r.c;
  return result;
}

/** Ticket sugerido para uma categoria numa cidade: base × multiplicador do tier. */
export function estimateTicket(baseTicket: number, tier: MarketTier): number {
  return Math.round((baseTicket * ticketMultiplierForTier(tier)) / 50) * 50; // arredonda a R$ 50
}

/* ------------------------------------------------------------------ */
/*  Categorias de negócio configuráveis                                */
/* ------------------------------------------------------------------ */

const CATEGORY_SEED: Array<{ name: string; propensity: number; baseTicket: number }> = [
  // Alta propensão: serviços locais que vivem de agendamento e busca no Google
  { name: "Clínica Odontológica", propensity: 95, baseTicket: 2800 },
  { name: "Estética & Saúde", propensity: 92, baseTicket: 2600 },
  { name: "Advocacia", propensity: 88, baseTicket: 3200 },
  { name: "Fisioterapia", propensity: 85, baseTicket: 2200 },
  { name: "Psicologia", propensity: 84, baseTicket: 1800 },
  { name: "Arquitetura & Engenharia", propensity: 82, baseTicket: 3500 },
  { name: "Nutrição", propensity: 80, baseTicket: 1800 },
  { name: "Pet Shop & Veterinária", propensity: 78, baseTicket: 2000 },
  { name: "Academia & Pilates", propensity: 76, baseTicket: 2200 },
  { name: "Ótica", propensity: 74, baseTicket: 2400 },
  // Média propensão
  { name: "Imobiliária", propensity: 65, baseTicket: 3000 },
  { name: "Salão de Beleza / Barbearia", propensity: 62, baseTicket: 1500 },
  { name: "Auto Center / Mecânica", propensity: 58, baseTicket: 1600 },
  { name: "Buffet & Eventos", propensity: 56, baseTicket: 2500 },
  { name: "Escola & Cursos", propensity: 55, baseTicket: 2600 },
  { name: "Restaurante", propensity: 50, baseTicket: 1400 },
  // Baixa propensão
  { name: "Mercado & Açougue", propensity: 30, baseTicket: 1200 },
  { name: "Combustíveis / Posto", propensity: 20, baseTicket: 2000 },
  { name: "Todas as Categorias", propensity: 50, baseTicket: 2000 },
];

/** Garante que as categorias padrão existem (seed idempotente). Retorna total ativo. */
export function ensureCategoriesSeeded(): number {
  const db = getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS business_categories (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      propensity INTEGER NOT NULL DEFAULT 50,
      baseTicket INTEGER NOT NULL DEFAULT 2000,
      is_active INTEGER NOT NULL DEFAULT 1
    );
  `);
  const insert = db.prepare(
    "INSERT OR IGNORE INTO business_categories (id, name, propensity, baseTicket, is_active) VALUES (@id, @name, @propensity, @baseTicket, 1)"
  );
  const tx = db.transaction(() => {
    CATEGORY_SEED.forEach((c, i) => {
      insert.run({ id: `cat_${i + 1}`, name: c.name, propensity: c.propensity, baseTicket: c.baseTicket });
    });
  });
  tx();
  const row = db.prepare("SELECT COUNT(*) AS c FROM business_categories WHERE is_active = 1").get() as any;
  return row?.c || 0;
}

function rowToCategory(row: any): BusinessCategory {
  return {
    id: row.id,
    name: row.name,
    propensity: row.propensity,
    baseTicket: row.baseTicket ?? row.base_ticket,
    isActive: Boolean(row.is_active),
  };
}

export function getBusinessCategories(opts?: { activeOnly?: boolean }): BusinessCategory[] {
  ensureCategoriesSeeded();
  const rows = getDb()
    .prepare(`SELECT * FROM business_categories ${opts?.activeOnly ? "WHERE is_active = 1" : ""} ORDER BY propensity DESC, name`)
    .all() as any[];
  return rows.map(rowToCategory);
}

export function upsertBusinessCategory(cat: { id?: string; name: string; propensity: number; baseTicket: number; isActive?: boolean }): BusinessCategory {
  ensureCategoriesSeeded();
  const db = getDb();
  const id = cat.id || `cat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  db.prepare(
    `INSERT INTO business_categories (id, name, propensity, baseTicket, is_active)
     VALUES (@id, @name, @propensity, @baseTicket, @isActive)
     ON CONFLICT(name) DO UPDATE SET propensity = @propensity, baseTicket = @baseTicket, is_active = @isActive`
  ).run({
    id,
    name: cat.name.trim(),
    propensity: Math.max(0, Math.min(100, Math.round(cat.propensity))),
    baseTicket: Math.max(0, Math.round(cat.baseTicket)),
    isActive: cat.isActive === false ? 0 : 1,
  });
  const row = db.prepare("SELECT * FROM business_categories WHERE name = @name").get({ name: cat.name.trim() }) as any;
  return rowToCategory(row);
}

/** Ticket estimado para uma categoria de negócio numa cidade específica. */
export function estimateTicketForCategory(categoryName: string, ibgeCode: string): { category: BusinessCategory | undefined; city: City | undefined; suggestedTicket: number } {
  const cat = getBusinessCategories().find((c) => c.name.toLowerCase() === categoryName.trim().toLowerCase());
  const city = getCityByCode(ibgeCode);
  if (!cat || !city) return { category: cat, city, suggestedTicket: 0 };
  return { category: cat, city, suggestedTicket: estimateTicket(cat.baseTicket, city.marketTier) };
}
