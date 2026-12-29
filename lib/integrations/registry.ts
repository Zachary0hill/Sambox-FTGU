// Integrations a Super Admin can connect from Workspace Settings > Integrations. Shared by the Settings UI and the
// server routes, so nothing secret lives here: fields marked `secret` go to Supabase Vault, the rest to
// integrations.config.

export type ProviderId =
  | 'xai' | 'anthropic' | 'openai' | 'gemini' | 'monday' | 'apify' | 'browserbase' | 'firecrawl' | 'slack' | 'youtube' | 'buffer' | 'n8n' | 'drive' | 'gmail' | 'frame' | 'vidiq' | 'virlo';

export type ProviderGroup = 'ai' | 'projects' | 'research' | 'inbox' | 'content' | 'automation';

export type ProviderField = {
  key: string;
  label: string;
  secret?: boolean;
  optional?: boolean;
  placeholder?: string;
  help?: string;
  defaultValue?: string;
  // 'models': picked from a dropdown of the models the key can use (the provider module's listModels).
  choices?: 'models';
};

export type ProviderDef = {
  id: ProviderId;
  name: string;
  group: ProviderGroup;
  docs: string;
  keyUrl: string;
  fields: ProviderField[];
  canSync?: boolean;
  description?: string;
  setupNote?: string;
  credentialLabel?: string;
  // Connected by signing in at the provider (app/api/integrations/<id>/connect) instead of pasting a token. The value
  // names what is being signed in to.
  signIn?: string;
};

export const GROUPS: [ProviderGroup, string, string][] = [
  ['ai', 'AI models', 'Power the Daily assistant and the research agent. Pick which one the assistant uses.'],
  ['projects', 'Projects', 'Keep the board in step with your project tools.'],
  ['research', 'Research and agent tools', 'Let the research agent and assistant search, scrape and browse the web.'],
  ['inbox', 'Inbox', 'Bring messages from other tools into the Inbox.'],
  ['content', 'Content and analytics', 'Show posted videos and social performance on the Content page.'],
  ['automation', 'Automation', 'Hand workflow events to other tools.'],
];

export const AI_PROVIDERS: ProviderId[] = ['anthropic', 'openai', 'gemini', 'xai'];

export const PROVIDERS: ProviderDef[] = [
  { id: 'xai', name: 'Grok', group: 'ai', docs: 'https://docs.x.ai/developers/rest-api-reference/inference', keyUrl: 'https://console.x.ai',
    description: 'Use Grok for the Daily assistant, project proposals and research drafting.',
    setupNote: 'Add an xAI API key and choose a language model. Import existing Claude or Grok briefs from New idea; chat subscriptions do not supply an API key.',
    fields: [{ key: 'apiKey', label: 'xAI API key', secret: true }, { key: 'model', label: 'Language model', choices: 'models', help: 'Choose a language model available to your key.' }] },
  {
    id: 'drive', name: 'Google Drive', group: 'projects', signIn: 'Google Drive',
    description: 'Sign in with the Google account that owns the project folders. Buffer drafts then use the Final in each project’s Drive folder.',
    docs: 'https://developers.google.com/identity/protocols/oauth2/web-server',
    keyUrl: 'https://console.cloud.google.com/apis/credentials', credentialLabel: 'Open Google Cloud credentials',
    setupNote: 'Once, in Google Cloud: 1) Enable the Google Drive API. 2) Publish the app under Google Auth Platform > Audience; while it is in Testing, Google ends the sign-in after 7 days. 3) Create an OAuth client of type Web application with the redirect address below. 4) Paste its client ID and secret here and connect. The app can read your Drive to find Finals, and can only add or change files it made itself.',
    fields: [
      { key: 'clientId', label: 'OAuth client ID', secret: true, placeholder: '...apps.googleusercontent.com' },
      { key: 'clientSecret', label: 'OAuth client secret', secret: true },
    ],
  },
  {
    id: 'gmail', name: 'Gmail', group: 'inbox',
    description: 'Connect a Gmail account for workspace email.',
    docs: 'https://developers.google.com/identity/protocols/oauth2/web-server',
    keyUrl: 'https://console.cloud.google.com/apis/credentials', credentialLabel: 'Set up OAuth credentials',
    setupNote: 'Enable the Gmail API and authorize your own Google OAuth client with offline access and gmail.send + gmail.metadata scopes. Enter its client ID, client secret and refresh token. This connects and tests credentials; sponsor links and invoices still use the existing email delivery service.',
    fields: [
      { key: 'clientId', label: 'OAuth client ID', secret: true, placeholder: '...apps.googleusercontent.com' },
      { key: 'clientSecret', label: 'OAuth client secret', secret: true },
      { key: 'refreshToken', label: 'OAuth refresh token', secret: true, help: 'Use your own client in Google OAuth Playground. A refresh token from another client will not work. See the setup guide for steps.' },
    ],
  },
  {
    id: 'frame', name: 'Frame.io', group: 'projects', canSync: true,
    description: 'Review in Frame.io. Uploads and the Status field move the board\'s Edit Status, and Edit Status changes on the board update the Frame.io Status.',
    docs: 'https://developer.frame.io/platform/v4/docs/guides/webhooks',
    keyUrl: 'https://developer.adobe.com/console/', credentialLabel: 'Open Adobe Developer Console',
    setupNote: 'In Adobe Developer Console: 1) Create new project. 2) Add API > Frame.io API. 3) Pick the credential: "OAuth Server-to-Server" if your Frame.io account is managed in Adobe Admin Console (nothing expires), otherwise "OAuth Web App" with any https redirect URI you control. 4) Copy the Client ID and Client secret here. For OAuth Web App also paste a refresh token (sign in once through the authorize link with the offline_access scope and exchange the code, as in the Frame.io quick start). 5) Save, then press Sync: the board creates the Frame.io webhook and stores its signing secret for you. After that, link each project to its Frame.io project, folder or file from the project drawer. A new upload or version sets the edit to In Review, and changing the Frame.io status to Changes Requested sets Needs Revision. Review comments leave the board status unchanged. It works the other way too: changing Edit Status on the board writes the matching Frame.io Status (Editing = In Progress, In Review = Needs Review, Needs Revision = Changes Requested, Approved = Approved) on the newest cut, so give the Frame.io Status field those options. Sync lists any that are missing. Legacy V2 developer tokens are not supported.',
    fields: [
      { key: 'clientId', label: 'Client ID', secret: true, optional: true, help: 'Adobe Developer Console > your project > the Frame.io credential > Client ID.' },
      { key: 'clientSecret', label: 'Client secret', secret: true, optional: true, help: 'Same page: Retrieve client secret. With a Server-to-Server credential this and the Client ID are all you need.' },
      { key: 'refreshToken', label: 'Refresh token', secret: true, optional: true, help: 'OAuth Web App credentials only. Lets the board renew access by itself; it is replaced automatically when Adobe issues a new one.' },
      { key: 'accessToken', label: 'Access token', secret: true, optional: true, help: 'Only if you have no client secret. It expires within a day, and Status changes stop syncing until you paste a new one.' },
      { key: 'statusMap', label: 'Status mapping', optional: true, placeholder: 'Needs Review=In Review, In Progress=Editing, Approved=Approved, Delivered=Approved', help: 'Frame.io status=Edit status, comma separated. Leave blank for the defaults: New version=In Review, Needs Review=In Review, In Progress=Editing, Changes Requested=Needs Revision, Approved=Approved, Delivered=Approved. Use Ignore to skip a status. Only Changes Requested maps to Needs Revision. Board changes write the default Frame.io status for each Edit Status, or another one mapped to it when Frame.io has no default option.' },
      { key: 'statusField', label: 'Status field name', optional: true, placeholder: 'Status', help: 'The Frame.io metadata field that holds the review status. Leave blank for Status.' },
      { key: 'accountId', label: 'Account ID', optional: true, help: 'Only if this credential can see more than one Frame.io account. Sync lists them.' },
      { key: 'frameWorkspaceId', label: 'Workspace ID', optional: true, help: 'Only if the account has more than one Frame.io workspace. Sync lists them.' },
      { key: 'webhookSecret', label: 'Webhook signing secret', secret: true, optional: true, help: 'Filled in by Sync. Paste one only if you created the webhook yourself with the Frame.io API, pointing at /api/webhooks/frame?ws=<this workspace id>.' },
    ],
  },
  {
    id: 'anthropic', name: 'Claude', group: 'ai',
    docs: 'https://docs.claude.com/en/api/overview', keyUrl: 'https://console.anthropic.com/settings/keys',
    fields: [
      { key: 'apiKey', label: 'API key', secret: true, placeholder: 'sk-ant-...' },
      { key: 'model', label: 'Model', defaultValue: 'claude-sonnet-5-5', choices: 'models', help: 'Models this key can use, newest first.' },
    ],
  },
  {
    id: 'openai', name: 'OpenAI', group: 'ai',
    docs: 'https://platform.openai.com/docs/api-reference', keyUrl: 'https://platform.openai.com/api-keys',
    fields: [
      { key: 'apiKey', label: 'API key', secret: true, placeholder: 'sk-...' },
      { key: 'model', label: 'Model', defaultValue: 'gpt-6.1-sol', choices: 'models', help: 'Chat models this key can use, newest first.' },
    ],
  },
  {
    id: 'gemini', name: 'Gemini', group: 'ai',
    docs: 'https://ai.google.dev/gemini-api/docs', keyUrl: 'https://aistudio.google.com/apikey',
    fields: [
      { key: 'apiKey', label: 'API key', secret: true, placeholder: 'AIza...' },
      { key: 'model', label: 'Model', defaultValue: 'gemini-3.8-flash', choices: 'models', help: 'Text models this key can use.' },
    ],
  },
  {
    id: 'monday', name: 'monday.com', group: 'projects', canSync: true,
    docs: 'https://developer.monday.com/api-reference/docs', keyUrl: 'https://developer.monday.com/api-reference/docs/authentication',
    fields: [
      { key: 'apiToken', label: 'API token', secret: true, placeholder: 'Personal API token', help: 'Profile picture > Developers > My access tokens.' },
      { key: 'boardId', label: 'Board ID', placeholder: '1234567890', help: 'The number in the board URL.' },
      { key: 'statusColumnId', label: 'Status column ID', optional: true, placeholder: 'status', help: 'Leave blank to use the board\'s first status column.' },
      { key: 'statusMap', label: 'Status mapping', optional: true, placeholder: 'Working on it=Editing, Done=Live', help: 'monday label=board status, comma separated. Labels with the same name match without it.' },
      { key: 'jobColumnId', label: 'Job number column ID', optional: true, placeholder: 'text', help: 'Optional. Links items to projects with the same job number; new items use it as their job number.' },
    ],
  },
  {
    id: 'apify', name: 'Apify', group: 'research',
    docs: 'https://docs.apify.com/api/v2', keyUrl: 'https://console.apify.com/settings/integrations',
    fields: [{ key: 'apiToken', label: 'API token', secret: true, placeholder: 'apify_api_...' }],
  },
  {
    id: 'browserbase', name: 'Browserbase', group: 'research',
    docs: 'https://docs.browserbase.com', keyUrl: 'https://www.browserbase.com/settings',
    fields: [
      { key: 'researchAllowanceUsd', label: 'Estimated research allowance (USD)', optional: true, help: 'Required for research. Conservative estimated cost of one source run across all selected topics. Reservations count against Rules limits; provider billing may differ.' },
      { key: 'apiKey', label: 'API key', secret: true, placeholder: 'bb_live_...' },
      { key: 'projectId', label: 'Project ID', placeholder: 'Project ID from Settings' },
    ],
  },
  {
    id: 'firecrawl', name: 'Firecrawl', group: 'research',
    docs: 'https://docs.firecrawl.dev', keyUrl: 'https://www.firecrawl.dev/app/api-keys',
    fields: [{ key: 'apiKey', label: 'API key', secret: true, placeholder: 'fc-...' }],
  },
  {
    id: 'vidiq', name: 'vidIQ', group: 'research',
    description: 'YouTube keyword research, outliers, trends and transcripts for the assistant and research agent.',
    docs: 'https://vidiq.com/mcp/', keyUrl: 'https://app.vidiq.com/account/settings/mcp', credentialLabel: 'Create an MCP API key',
    setupNote: 'Uses vidIQ\'s MCP server with a read-only API key, so it can research but never edit your channels. Each research call spends vidIQ credits (most cost 5).',
    fields: [
      { key: 'researchAllowanceUsd', label: 'Estimated research allowance (USD)', optional: true, help: 'Required for research. Conservative estimated cost of one source run across all selected topics. Reservations count against Rules limits; provider billing may differ.' },
      { key: 'apiKey', label: 'MCP API key', secret: true, help: 'vidIQ > Account settings > MCP > Create API key. Works on every vidIQ plan, including Free.' },
      { key: 'tools', label: 'Tools', optional: true, placeholder: 'vidiq_keyword_research, vidiq_outliers, vidiq_trending_videos, vidiq_subscriber_insights, vidiq_video_transcript, vidiq_generate_titles', help: 'vidIQ tool names the assistant may call, comma separated. Leave blank for the defaults shown. Names with or without the vidiq_ prefix are accepted.' },
    ],
  },
  {
    id: 'virlo', name: 'Virlo', group: 'research',
    description: 'TikTok, YouTube Shorts and Instagram Reels trends, hooks, sounds and live search for the assistant and research agent.',
    docs: 'https://dev.virlo.ai/docs', keyUrl: 'https://dev.virlo.ai/dashboard/api-keys', credentialLabel: 'Create an API key',
    setupNote: 'Billed from your prepaid Virlo balance: live search is $0.01 a call, trends, hooks and sounds $0.05 to $0.25. The assistant can read data but never creates agents or tracking on your Virlo account.',
    fields: [
      { key: 'apiKey', label: 'API key', secret: true, placeholder: 'virlo_tkn_...', help: 'dev.virlo.ai > Dashboard > API keys.' },
      { key: 'tools', label: 'Tools', optional: true, placeholder: 'get_trends_digest, get_trending_videos, get_content_trends, get_trending_hooks, search_hashtags, get_trending_sounds, raw_search, raw_transcript', help: 'Virlo MCP tool names the assistant may call, comma separated. Leave blank for the defaults shown. Paid lookups like lookup_creator ($0.50+) can be added here.' },
    ],
  },
  {
    id: 'slack', name: 'Slack', group: 'inbox', canSync: true,
    docs: 'https://docs.slack.dev/apis/web-api', keyUrl: 'https://api.slack.com/apps',
    fields: [
      { key: 'botToken', label: 'Bot token', secret: true, placeholder: 'xoxb-...', help: 'From your Slack app\'s OAuth & Permissions page.' },
      { key: 'signingSecret', label: 'Signing secret', secret: true, optional: true, placeholder: 'For real-time events once deployed', help: 'Basic Information > App Credentials. Needed for live events at /api/webhooks/slack.' },
      { key: 'channels', label: 'Channels to watch', optional: true, placeholder: 'C0123ABCD, C0456EFGH', help: 'Channel IDs or names, comma separated. Blank watches every channel the bot is in. Mentions and DMs always come through.' },
      { key: 'alertChannel', label: 'Alerts channel', optional: true, placeholder: 'C0123ABCD', help: 'Channel ID for automation and notification alerts. Needs the chat:write scope and the bot in the channel. Add users:read.email so alerts @mention people.' },
    ],
  },
  {
    id: 'youtube', name: 'YouTube', group: 'content', canSync: true,
    docs: 'https://developers.google.com/youtube/v3/docs', keyUrl: 'https://console.cloud.google.com/apis/credentials',
    fields: [
      { key: 'apiKey', label: 'API key', secret: true, placeholder: 'AIza...', help: 'A Google Cloud key with YouTube Data API v3 enabled. Application restrictions: None or IP addresses (the sync runs on the server).' },
      { key: 'channelIds', label: 'Channels', placeholder: 'UC..., @handle', help: 'Channel IDs or @handles, comma separated. The ID is under YouTube Studio > Settings > Channel > Advanced settings.' },
    ],
  },
  {
    id: 'buffer', name: 'Buffer', group: 'content', canSync: true,
    docs: 'https://developers.buffer.com', keyUrl: 'https://publish.buffer.com/settings/api',
    fields: [{
      key: 'apiKey', label: 'API key', secret: true, placeholder: 'Buffer API key',
      help: 'In Buffer: Settings > API > create a key. Brings channels, sent posts and post metrics to the Content page. Buffer\'s API does not share comments or DMs, so those stay in Buffer.',
    }],
  },
  {
    id: 'n8n', name: 'n8n', group: 'automation',
    docs: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/', keyUrl: 'https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/',
    fields: [
      { key: 'webhookUrl', label: 'Webhook URL', secret: true, placeholder: 'https://your-n8n/webhook/...', help: 'The Production URL of a Webhook node (POST). Activate the workflow first: saving sends a ping with type "ping".' },
      { key: 'headerName', label: 'Header name', optional: true, placeholder: 'X-FTGU-Secret', help: 'Optional Header Auth. Leave blank to use X-FTGU-Secret.' },
      { key: 'headerValue', label: 'Header value', secret: true, optional: true, placeholder: 'Shared secret', help: 'Optional. Sent with every webhook so n8n can reject other callers.' },
    ],
  },
];

export const providerById = (id: string): ProviderDef | undefined => PROVIDERS.find((p) => p.id === id);

// The software's own logo, served from public/logos. vidIQ and Virlo only publish raster icons.
export const providerLogo = (id: ProviderId): string => '/logos/' + id + (id === 'vidiq' || id === 'virlo' ? '.png' : '.svg');
