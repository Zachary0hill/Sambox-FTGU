// Suggestions are local to the visible notes. An administrator explicitly attaches each topic to a note.
export const decisionTopics = {
  mentions: { title: 'Comment mentions', question: 'Who should receive a comment tag, and where should they see it?', evidence: 'A tagged Manager or assigned editor who can read a project comment receives an Inbox mention.', choices: ['Inbox mention for the tagged person', 'Also notify the assigned editor', 'Specify another delivery channel'], match: /mention|tag.{0,40}(editor|comment|notif)|notif.{0,35}tag/i, role: 'Tagged team member', nav: 'alerts', path: '/inbox' },
  revisions: { title: 'Needs Edits', question: 'Where should a reviewer request edits and where should the editor find them?', evidence: 'Mark as Needs Edits sends an edit in progress or in review to Needs Revision. Reviewers can use the project drawer or the Post Production status picker. The assigned editor can then resubmit.', choices: ['Use the existing editor revision queue', 'Change the review action wording', 'Change where revisions appear'], match: /needs? (edit|revision)|request.{0,12}revision/i, role: 'Reviewer and assigned editor', nav: 'projects', path: '/projects' },
  job_codes: { title: 'Job numbers', question: 'Which numbering convention should shorts and long-form projects use?', evidence: 'Numbers follow [CLIENT]-[TYPE][YYMM]-[SEQ], counted per client, type and month. Examples include JXS-S2611-01 and PODH-Y2611-03.', choices: ['Use client, format, month and sequence', 'Specify another convention'], match: /job\s*#|job.{0,15}(number|code)/i, role: 'Project manager', nav: 'projects', path: '/projects' },
  duplicates: { title: 'Duplicate selected projects', question: 'Does the copy carry the materials you need to tailor this project?', evidence: 'Select a project row and choose Duplicate. The copy gets a new job number and keeps the brief, script package, references and checklist. Dates, assignments, approvals and uploads start fresh.', choices: [], match: /duplicat.{0,28}(tab|board|project)|copy.{0,15}(tab|board)/i, role: 'Super Admin or permitted Manager', nav: 'projects', path: '/projects' },
  ideas_nav: { title: 'Ideas under Daily', question: 'Can you reach Ideas & Research where you expect it?', evidence: 'Ideas & Research appears immediately below Daily in the desktop and mobile menus for Super Admins and Managers with Ideas access.', choices: ['Sidebar order meets the need', 'Show Ideas inside Daily'], match: /idea.{0,55}daily|daily.{0,55}idea/i, role: 'Super Admin or Manager', nav: 'ideas', path: '/ideas' },
  manager_import: { title: 'Manager idea handoff', question: 'Can the Manager complete the client handoff with reviewed imports, or is an automated provider step needed?', evidence: 'A permitted Manager can import a written brief, choose a client, approve the idea and open the linked project with its script.', choices: ['Reviewed import meets the need', 'Specify the automated provider step'], match: /grok|claude|manager.{0,40}(board|client)/i, role: 'Manager with Ideas access', nav: 'ideas', path: '/ideas' },
};

export const decisionStates = { needs_decision: 'Needs decision', ready_to_try: 'Ready to try', accepted: 'Accepted' };

export function decisionTarget(topic, note, review, projects, sections, me) {
  const def = decisionTopics[topic];
  if (!def || !sections.includes(def.nav)) return null;
  const manager = me.uiRole === 'manager';
  if (me.uiRole !== 'admin') {
    const allowed = {
      mentions: me.perms.has('comments:view'),
      revisions: (manager || me.uiRole === 'editor') && me.perms.has('edits:edit'),
      job_codes: manager && me.perms.has('projects:view'),
      duplicates: manager && ['projects:view','projects:edit','projects:create'].every(key => me.perms.has(key)),
      ideas_nav: manager && sections.includes('ideas'),
      manager_import: manager && ['ideas:create','ideas:approve','projects:view'].every(key => me.perms.has(key)),
    };
    if (!allowed[topic]) return null;
  }
  const saved = String(note?.page_path || '').split('?');
  const params = new URLSearchParams(saved[0] === '/projects' ? saved[1] : '');
  const job = def.nav === 'projects' ? params.get('project') : null;
  if (def.nav === 'projects' && (review?.project_id || job)) {
    const project = projects.find(row => review?.project_id ? row.id === review.project_id : row.job === job);
    if (project && (me.uiRole !== 'editor' || project.editorId === me.id)) return { href: '/projects?project=' + encodeURIComponent(project.job), label: 'Try it on ' + project.title };
    return { href: def.path, label: 'Try it in the dashboard', reason: 'The linked project is unavailable to this account.' };
  }
  return { href: def.path, label: 'Try it' };
}
