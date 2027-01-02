import { describe, it, expect } from 'bun:test';
import {
  SESSION_TOOL_DEFS,
  getSessionToolDefs,
  getSessionToolNames,
  getSessionToolRegistry,
  getSessionSafeAllowedToolNames,
  getSessionSafeBlockedToolNames,
  getToolDefsAsJsonSchema,
  CODING_PROFILE_TOOLS,
  CODING_ONLY_TOOLS,
  CODE_GRAPH_TOOL_NAMES,
  COMPUTER_TOOL_NAMES,
  DATABASE_TOOL_NAMES,
  COMPANY_MAP_TOOL_NAMES,
  OFFICE_TOOLS,
  REVIEW_TOOLS, THREAD_ONLY_TOOLS,
  TRY_OUT_ONLY_TOOLS,
  NOT_FOR_THREADS_TOOLS,
  TEAM_TOOLS,
  ARTIFACT_SURFACE_TOOLS,
  SPECS_AGENT_APP_TOOLS,
  SPECS_HELPER_APP_TOOLS,
} from './tool-defs.ts';
import { ARTIFACT_TOOL_NAMES } from '@nexgile/core/types';

describe('session tool filtering helpers', () => {
  // #1711: "Whether it holds" let a thread tick lines about code that never ran
  it('says in both report tools that code which did not run meets no "Done when" line', () => {
    const schemas = getToolDefsAsJsonSchema({ includeThreadReport: true, forThread: true });
    const text = (name: string) => JSON.stringify(schemas.find(tool => tool.name === name)?.inputSchema);
    expect(text('report_to_project')).toContain('Code you only read or a test that did not run: false');
    expect(text('done_when_progress')).toContain('by running it or a test of it');
    // #1720: a run that only reads gave the whole answer and reported each line about it as not met
    expect(text('report_to_project')).toContain('true when this report says it, also when you only read the code');
  });

  it('excludes developer feedback tool when includeDeveloperFeedback is false', () => {
    const defs = getSessionToolDefs({ includeDeveloperFeedback: false });
    const names = defs.map(d => d.name);

    expect(names.includes('send_developer_feedback')).toBe(false);
  });

  it('includes developer feedback tool when includeDeveloperFeedback is true', () => {
    const defs = getSessionToolDefs({ includeDeveloperFeedback: true });
    const names = defs.map(d => d.name);

    expect(names.includes('send_developer_feedback')).toBe(true);
  });

  it('offers an answer of the Specs agent only what reads the code or works something out, each tool behind its own switch', () => {
    const everything = { includeCodeGraph: true, includeCodeHistory: true, includeRepositoryWiki: true, includeDatabases: true, includeCompanyMap: true, includeMapQuestions: true, includeComputers: true, includeLargeFiles: true, includeTeamTools: true, includeBrowser: true, includePhones: true, includeHelpers: true, platform: 'linux' as const };
    expect(getSessionToolNames({ ...everything, forSpecsAgent: true })).toEqual(new Set(SPECS_AGENT_APP_TOOLS));
    expect([...getSessionToolNames({ forSpecsAgent: true, platform: 'linux' })].sort()).toEqual(['call_llm', 'mermaid_validate', 'script_sandbox']);
    const blocked = getSessionSafeBlockedToolNames();
    for (const name of SPECS_AGENT_APP_TOOLS) expect(blocked.has(name)).toBe(false);
  });

  it('offers the tools of the company map only with their own word, and each of them only reads (ACR-3)', () => {
    expect([...COMPANY_MAP_TOOL_NAMES]).toEqual(['company_map_search', 'company_map_read', 'data_ask']);
    for (const name of COMPANY_MAP_TOOL_NAMES) {
      expect(getSessionToolNames({ includeDatabases: true }).has(name)).toBe(false);
      expect(getSessionToolNames({ includeCompanyMap: true }).has(name)).toBe(true);
      expect(getSessionToolNames({ includeCompanyMap: true, profile: 'coding' }).has(name)).toBe(true);
      expect(SESSION_TOOL_DEFS.find((def) => def.name === name)).toMatchObject({ safeMode: 'allow', readOnly: true });
    }
  });

  it('names the company map to no agent that cannot ask it, also where there are databases (PRV-6)', () => {
    const told = (options: Parameters<typeof getToolDefsAsJsonSchema>[0]) => JSON.stringify(getToolDefsAsJsonSchema(options).filter(({ name }) => name.startsWith('database_')));
    expect(told({ includeDatabases: true })).not.toMatch(/company.map|data_ask|from_map/i);
    expect(told({ includeDatabases: true })).toContain('does_not_say');
    expect(told({ includeDatabases: true, includeCompanyMap: true })).toMatch(/data_ask.*not_from_map/);
  });

  it('offers the question to the company map from a computer only with its own word, and it only reads (USE-2)', () => {
    expect(getSessionToolNames({ includeDatabases: true, includeCompanyMap: true }).has('company_map_ask')).toBe(false);
    for (const profile of [undefined, 'coding'] as const) expect(getSessionToolNames({ includeMapQuestions: true, ...(profile && { profile }) }).has('company_map_ask')).toBe(true);
    // and it brings no tool with it that reads a source
    expect([...getSessionToolNames({ includeMapQuestions: true })].filter((name) => !getSessionToolNames({}).has(name))).toEqual(['company_map_ask']);
    expect(SESSION_TOOL_DEFS.find((def) => def.name === 'company_map_ask')).toMatchObject({ safeMode: 'allow', readOnly: true });
  });

  it('offers a helper of such an answer only what reads the code, and never helpers of its own (LIV-3)', () => {
    const everything = { includeCodeGraph: true, includeCodeHistory: true, includeRepositoryWiki: true, includeDatabases: true, includeCompanyMap: true, includeMapQuestions: true, includeComputers: true, includeLargeFiles: true, includeTeamTools: true, includeBrowser: true, includePhones: true, includeHelpers: true, platform: 'linux' as const };
    expect(getSessionToolNames({ ...everything, forSpecsAgent: true, forSpecsHelper: true })).toEqual(new Set(SPECS_HELPER_APP_TOOLS));
    expect(getSessionToolNames({ forSpecsAgent: true, forSpecsHelper: true, platform: 'linux' })).toEqual(new Set());
    for (const name of SPECS_HELPER_APP_TOOLS) expect(SPECS_AGENT_APP_TOOLS.has(name)).toBe(true);
    expect(getSessionToolNames({}).has('ask_helpers')).toBe(false);
  });

  it('hides the decide tool unless includeDecide is true', () => {
    expect(getSessionToolDefs().some(d => d.name === 'decide')).toBe(false);
    expect(getSessionToolDefs({ includeDeveloperFeedback: true }).some(d => d.name === 'decide')).toBe(false);
    expect(getSessionToolDefs({ includeDecide: false }).some(d => d.name === 'decide')).toBe(false);
    expect(getSessionToolDefs({ includeDecide: true }).some(d => d.name === 'decide')).toBe(true);
    expect(getToolDefsAsJsonSchema({ prefix: 'mcp__session__' }).some(d => d.name === 'mcp__session__decide')).toBe(false);
    expect(getToolDefsAsJsonSchema({ prefix: 'mcp__session__', includeDecide: true }).some(d => d.name === 'mcp__session__decide')).toBe(true);
    // Unfiltered constants still know the tool so backends can execute it once advertised.
    expect(SESSION_TOOL_DEFS.some(d => d.name === 'decide' && d.executionMode === 'registry' && d.readOnly === true)).toBe(true);
  });

  it('name set and registry stay aligned for filtered output', () => {
    const names = getSessionToolNames({ includeDeveloperFeedback: false });
    const registry = getSessionToolRegistry({ includeDeveloperFeedback: false });

    expect(registry.has('send_developer_feedback')).toBe(false);
    expect(names.has('send_developer_feedback')).toBe(false);

    for (const name of names) {
      expect(registry.has(name)).toBe(true);
    }
  });

  it('json schema conversion respects includeDeveloperFeedback filter', () => {
    const defs = getToolDefsAsJsonSchema({ includeDeveloperFeedback: false });
    const names = defs.map(d => d.name);

    expect(names.includes('send_developer_feedback')).toBe(false);
  });

  it('all canonical session tools declare safeMode metadata', () => {
    for (const def of SESSION_TOOL_DEFS) {
      expect(def.safeMode === 'allow' || def.safeMode === 'block').toBe(true);
    }
  });

  it('safe-mode helper sets classify expected tools', () => {
    const allowed = getSessionSafeAllowedToolNames();
    const blocked = getSessionSafeBlockedToolNames();

    expect(allowed.has('send_developer_feedback')).toBe(true);
    expect(allowed.has('call_llm')).toBe(true);
    expect(allowed.has('browser_tool')).toBe(true);
    expect(allowed.has('script_sandbox')).toBe(true);
    // decide only reads and judges; Explore-safe once it is advertised
    expect(getSessionSafeAllowedToolNames({ includeDecide: true }).has('decide')).toBe(true);

    expect(blocked.has('source_oauth_trigger')).toBe(true);
    expect(blocked.has('source_credential_prompt')).toBe(true);
    expect(blocked.has('spawn_session')).toBe(true);
    // Writes the project's MEMORY.md
    expect(blocked.has('project_memory_append')).toBe(true);

    // Pages: reads are Explore-safe, mutations are not
    expect(allowed.has('list_pages')).toBe(true);
    expect(allowed.has('get_page')).toBe(true);
    expect(blocked.has('create_page')).toBe(true);
    expect(blocked.has('update_page')).toBe(true);
    expect(blocked.has('write_page_data')).toBe(true);
    expect(blocked.has('delete_page')).toBe(true);
  });

  it('MCP source resource and prompt tools are read-only and Explore-safe', () => {
    const allowed = getSessionSafeAllowedToolNames({ prefix: 'mcp__session__' });
    for (const name of ['source_list_resources', 'source_read_resource', 'source_list_prompts', 'source_get_prompt']) {
      expect(allowed.has(`mcp__session__${name}`)).toBe(true);
      expect(SESSION_TOOL_DEFS.some(d => d.name === name && d.executionMode === 'registry' && d.readOnly === true)).toBe(true);
    }
  });

  // Found in the app: script_sandbox was offered on Windows, where it has no isolation backend,
  // and every call failed with "no supported isolation backend is available"
  it('offers a tool only on the platforms it can run on', () => {
    const offered = (platform?: NodeJS.Platform) => getSessionToolDefs({ platform }).map(d => d.name);
    expect(offered('win32')).not.toContain('script_sandbox');
    expect(offered('darwin')).toContain('script_sandbox');
    expect(offered('linux')).toContain('script_sandbox');
    // Classification leaves the platform unset: Explore still knows the tool only reads
    expect(offered()).toContain('script_sandbox');
    expect(getSessionSafeAllowedToolNames().has('script_sandbox')).toBe(true);
    // Nothing else depends on the platform
    expect(offered('win32')).toEqual(offered('linux').filter(name => name !== 'script_sandbox'));
  });

  it('safe-mode helpers support MCP prefixing', () => {
    const allowedPrefixed = getSessionSafeAllowedToolNames({ prefix: 'mcp__session__' });
    const blockedPrefixed = getSessionSafeBlockedToolNames({ prefix: 'mcp__session__' });

    expect(allowedPrefixed.has('mcp__session__send_developer_feedback')).toBe(true);
    expect(allowedPrefixed.has('mcp__session__call_llm')).toBe(true);
    expect(allowedPrefixed.has('mcp__session__script_sandbox')).toBe(true);
    expect(blockedPrefixed.has('mcp__session__source_oauth_trigger')).toBe(true);
    expect(blockedPrefixed.has('mcp__session__spawn_session')).toBe(true);
  });

  it('computer_use has the film only on a cloud workspace\'s own screen (MCH-7)', () => {
    const tool = (includeComputerUse?: boolean | 'workspace') => getSessionToolDefs({ includeComputerUse }).find(def => def.name === 'computer_use');
    const actions = (def: ReturnType<typeof tool>) => (def!.inputSchema as unknown as { shape: { action: { options: string[] } } }).shape.action.options;
    expect(tool()).toBeUndefined();
    expect(tool(false)).toBeUndefined();
    expect(actions(tool(true))).not.toContain('start_film');
    expect(tool(true)!.description).not.toContain('workspace');
    expect(actions(tool('workspace'))).toEqual([...actions(tool(true)), 'start_film', 'stop_film']);
    expect(tool('workspace')!.safeMode).toBe('block');
    expect(tool('workspace')!.description).toContain('Screen panel');
  });

  it('phone_tool only where phones can start (MCH-8), and never in Explore', () => {
    const tool = (includePhones?: boolean) => getSessionToolDefs({ includePhones }).find(def => def.name === 'phone_tool');
    expect(tool()).toBeUndefined();
    expect(tool(false)).toBeUndefined();
    expect(tool(true)!.safeMode).toBe('block');
    expect(getSessionSafeAllowedToolNames({ includePhones: true }).has('phone_tool')).toBe(false);
  });

  describe('agent profile', () => {
    const names = (options?: Parameters<typeof getSessionToolDefs>[0]) => getSessionToolDefs(options).map(d => d.name);

    it('default profile: every tool except the Coding-only PR tools', () => {
      expect(names({ profile: 'default' })).toEqual(names());
      expect(names({ profile: 'default', includeDecide: true })).toEqual(names({ includeDecide: true }));
      // The code graph tools are off unless the host keeps code graphs (includeCodeGraph), code_history unless it
      // answers that (includeCodeHistory), read_repository_wiki unless it has a wiki to read (includeRepositoryWiki), the database_* tools unless it reaches databases (includeDatabases), company_map_ask unless the sign-in of somebody's own computer may ask a company map (includeMapQuestions), the computer_* tools unless the person lets the cloud use a folder (includeComputers), fetch_large_file unless it fetches files kept in Git LFS (includeLargeFiles), and save_in_editor unless the chat is used from an editor (includeEditor).
      // Office tools are off unless Office add-ins are on; computer_use is off unless the user turned it on;
      // report_to_project and message_project only in a session that runs a project's thread (THR-04,
      // THR-10). attempt_completion is in every chat, as in the Coding Agent. team_message and
      // team_tasks only to a team's members and to chats that can start a team (includeTeamTools).
      // ask_helpers only to an answer of the Specs agent that may have helpers (includeHelpers, LIV-3).
      const everything = { includeDecide: true, includeOffice: true, includeComputerUse: true, includePhones: true, includeCodeGraph: true, includeCodeHistory: true, includeRepositoryWiki: true, includeDatabases: true, includeCompanyMap: true, includeMapQuestions: true, includeComputers: true, includeLargeFiles: true, includeEditor: true, includeThreadReport: true, includeRunSteps: true, includeIncident: true, includeMeasure: true, includeTryItOut: true, includeAttemptCompletion: true, includeTeamTools: true, includeHelpers: true, includeStacks: true, includeReviews: true };
      expect(names(everything)).toEqual(SESSION_TOOL_DEFS.map(d => d.name).filter(name => !CODING_ONLY_TOOLS.has(name) && !TRY_OUT_ONLY_TOOLS.has(name)));
      // The agent that tries out what has no window does not get the screen (MCH-7)
      expect(names({ ...everything, includeTryOut: 'commands' })).toEqual(SESSION_TOOL_DEFS.map(d => d.name).filter(name => !CODING_ONLY_TOOLS.has(name) && name !== 'computer_use'));
      expect(names({ includeDecide: true })).toEqual(SESSION_TOOL_DEFS.map(d => d.name).filter(name => !CODING_ONLY_TOOLS.has(name) && !OFFICE_TOOLS.has(name) && name !== 'company_map_ask' && name !== 'computer_use' && name !== 'phone_tool' && !CODE_GRAPH_TOOL_NAMES.has(name) && name !== 'code_history' && name !== 'read_repository_wiki' && !DATABASE_TOOL_NAMES.has(name) && !COMPANY_MAP_TOOL_NAMES.has(name) && !COMPUTER_TOOL_NAMES.has(name) && name !== 'fetch_large_file' && name !== 'save_in_editor' && !THREAD_ONLY_TOOLS.has(name) && !TRY_OUT_ONLY_TOOLS.has(name) && !TEAM_TOOLS.has(name) && name !== 'ask_helpers' && name !== 'failed_checks' && name !== 'stack_threads' && !REVIEW_TOOLS.has(name)));
      expect([...TEAM_TOOLS]).toEqual(['team_message', 'team_tasks']);
      expect(names({ profile: 'coding', includeTeamTools: true })).toEqual(expect.arrayContaining(['team_message', 'team_tasks']));
      expect(names({ profile: 'coding' })).not.toContain('team_message');
      expect([...CODING_ONLY_TOOLS]).toEqual(['pr_status', 'pr_bind', 'pr_unbind', 'pr_set_auto_merge']);
      // THR-14: run_app starts a thread's app, so only a thread is offered it, and Explore never runs it.
      expect(THREAD_ONLY_TOOLS.has('run_app')).toBe(true);
      expect(names()).not.toContain('run_app');
      expect(names({ includeThreadReport: true })).toContain('run_app');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'run_app')?.safeMode).toBe('block');
      // PRQ-8: why a check failed, for who has a pull request: a thread and a Coding chat. It only reads.
      expect(names({ includeThreadReport: true })).toContain('failed_checks');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'failed_checks')).toMatchObject({ safeMode: 'allow', readOnly: true });
      // #2305: the comments of a request only where a Git host other than GitHub is connected, and only for who has a request.
      // Reading them goes in every mode; an answer is seen by others, so never in the mode that only reads.
      for (const name of REVIEW_TOOLS) {
        expect(names({ includeThreadReport: true })).not.toContain(name);
        expect(names({ includeReviews: true })).not.toContain(name);
        expect(names({ includeThreadReport: true, includeReviews: true })).toContain(name);
        expect(names({ profile: 'coding', includeReviews: true })).toContain(name);
      }
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'review_comments')).toMatchObject({ safeMode: 'allow', readOnly: true });
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'answer_review')?.safeMode).toBe('block');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'answer_review')?.readOnly).not.toBe(true);
      // CWK-2: report_step only where the thread's cloud run has steps.
      expect(names({ includeThreadReport: true })).not.toContain('report_step');
      expect(names({ includeRunSteps: true })).not.toContain('report_step');
      expect(names({ includeThreadReport: true, includeRunSteps: true, forThread: true })).toContain('report_step');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'report_step')?.safeMode).toBe('allow');
      // PRQ-10: stack_threads only where stacks of pull requests are switched on. It changes the workstream.
      expect(names({ includeStacks: true })).toContain('stack_threads');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'stack_threads')?.safeMode).toBe('block');
      // AUT-6: report_incident only where the thread looks into an alarm, also in the mode that only reads.
      expect(names({ includeThreadReport: true, includeRunSteps: true })).not.toContain('report_incident');
      expect(names({ includeIncident: true })).not.toContain('report_incident');
      expect(names({ includeThreadReport: true, includeIncident: true, forThread: true })).toContain('report_incident');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'report_incident')?.safeMode).toBe('allow');
      // SCN-5: measure only where a thread's repair is proved by a number. It only reads and records.
      expect(names({ includeThreadReport: true, includeIncident: true })).not.toContain('measure');
      expect(names({ includeMeasure: true })).not.toContain('measure');
      expect(names({ includeThreadReport: true, includeMeasure: true, forThread: true })).toContain('measure');
      expect(SESSION_TOOL_DEFS.find(d => d.name === 'measure')?.safeMode).toBe('allow');
      // CWK-4: try_it_out only where a thread's change can be tried out, and what records it only for the agent that tries.
      expect(names({ includeThreadReport: true, includeRunSteps: true })).not.toContain('try_it_out');
      expect(names({ includeTryItOut: true })).not.toContain('try_it_out');
      expect(names({ includeThreadReport: true, includeTryItOut: true, forThread: true })).toContain('try_it_out');
      expect(names({ includeThreadReport: true, includeTryItOut: true }).filter(name => TRY_OUT_ONLY_TOOLS.has(name))).toEqual([]);
      expect(names({ includeTryOut: 'pages' }).filter(name => name.startsWith('try_'))).toEqual(['try_result']);
      expect(names({ profile: 'coding', includeTryOut: 'commands' }).filter(name => name.startsWith('try_'))).toEqual(['try_result', 'try_command']);
      // What has a window is tried on the workspace's screen, and nothing else is (MCH-7)
      const on = (includeTryOut?: 'pages' | 'commands' | 'windows') => names({ includeComputerUse: 'workspace', includeTryOut }).filter(name => /^(?:try_|computer_use|browser_tool|browser_handle)/.test(name));
      expect(on().sort()).toEqual(['browser_handle_dialog', 'browser_tool', 'computer_use']);
      expect(on('windows').sort()).toEqual(['computer_use', 'try_result']);
      expect(on('pages')).not.toContain('computer_use');
      expect(on('commands')).not.toContain('computer_use');
      const kinds = (includeComputerUse: boolean | 'workspace') => {
        const { inputSchema } = getSessionToolDefs({ includeTryItOut: true, includeThreadReport: true, includeComputerUse }).find(d => d.name === 'try_it_out')!;
        return ['command', 'window'].filter(kind => inputSchema.safeParse({ kind }).success);
      };
      expect([kinds('workspace'), kinds(true), kinds(false)]).toEqual([['command', 'window'], ['command'], ['command']]);
      expect(['try_it_out', 'try_result', 'try_command'].map(name => SESSION_TOOL_DEFS.find(d => d.name === name)?.safeMode)).toEqual(['block', 'allow', 'allow']);
      // #346: no one watches a thread, so it is not offered the tools that ask the person mid-turn
      // (it asks with a blocked report and its question); classification (forThread unset) keeps them.
      expect([...NOT_FOR_THREADS_TOOLS]).toEqual(['ask_followup_question', 'ask_questions']);
      expect(names({ includeThreadReport: true, forThread: true })).toContain('report_to_project');
      for (const profile of [undefined, 'coding'] as const) {
        const thread = names({ profile, includeThreadReport: true, forThread: true });
        expect(thread).not.toContain('ask_followup_question');
        expect(thread).not.toContain('ask_questions');
        expect(names({ profile })).toContain('ask_followup_question');
      }
      expect(getSessionSafeAllowedToolNames({ includeThreadReport: true })).toContain('ask_followup_question');
      for (const name of CODING_ONLY_TOOLS) {
        expect(names()).not.toContain(name);
        expect(CODING_PROFILE_TOOLS[name]).toBe('always'); // offered in every Coding session instead
      }
    });

    it('keeps only the always-on coding tools in a bare coding session', () => {
      const pages = ['list_pages', 'get_page', 'create_page', 'update_page', 'write_page_data', 'delete_page'];
      const artifacts = ['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'delete_artifact', 'export_artifact', 'write_artifact_data', 'read_rows', 'write_rows'];
      const prTools = ['pr_status', 'pr_bind', 'pr_unbind', 'pr_set_auto_merge', 'failed_checks'];
      expect(names({ profile: 'coding' })).toEqual([
        'SubmitPlan', 'switch_mode', 'ask_followup_question', 'ask_questions', 'new_task', 'new_parallel_tasks', 'message_task', 'attempt_completion', 'run_slash_command', 'batch_start_workers', 'look_at_3d_model', 'security_scan', 'run_journeys', 'plan_exit', 'spec_checkpoint', 'mermaid_validate', 'source_test', 'transform_data', 'send_developer_feedback', 'call_llm', 'spawn_session',
        'browser_tool', 'browser_request_takeover', 'browser_handle_dialog', 'dev_server', 'memory_read', 'update_folder_instructions', ...artifacts, ...pages, ...prTools, 'get_session_info', 'list_sessions', 'list_background_tasks',
      ]);
      expect(names({ profile: 'coding', includeDeveloperFeedback: false })).toEqual(names({ profile: 'coding' }).filter(name => name !== 'send_developer_feedback'));
    });

    it('keeps the browser behind its setting', () => {
      expect(names({ profile: 'coding', includeBrowser: false })).not.toContain('browser_tool');
      expect(names({ profile: 'coding', includeBrowser: false })).not.toContain('browser_request_takeover');
      expect(names({ profile: 'coding', includeBrowser: false })).not.toContain('browser_handle_dialog');
      expect(names({ profile: 'coding', includeBrowser: false })).toContain('create_page');
    });

    it('adds the other source tools only with enabled sources, project memory only with a project', () => {
      const withSources = names({ profile: 'coding', hasEnabledSources: true });
      expect(withSources).toContain('source_oauth_trigger');
      expect(withSources).toContain('source_list_resources');
      expect(withSources).not.toContain('project_memory_append');

      const withProject = names({ profile: 'coding', hasProject: true });
      expect(withProject).toContain('project_memory_append');
      expect(withProject).not.toContain('source_oauth_trigger');
      // source_test loads a source enabled after the session's tools were fixed, so it can't wait for one
      expect(withProject).toContain('source_test');
    });

    it('drops desktop-workflow tools even when their own flags are on', () => {
      const coding = names({ profile: 'coding', includeDecide: true, includeBrowser: true, hasEnabledSources: true, hasProject: true });
      for (const dropped of ['set_session_labels', 'set_session_status', 'archive_session', 'create_task', 'send_agent_message', 'decide', 'update_user_preferences', 'render_template', 'script_sandbox', 'config_validate']) {
        expect(coding).not.toContain(dropped);
      }
      expect(coding.every(name => name in CODING_PROFILE_TOOLS)).toBe(true);
    });

    it('lists only tools that exist in the registry', () => {
      const registered = new Set(SESSION_TOOL_DEFS.map(d => d.name));
      expect(Object.keys(CODING_PROFILE_TOOLS).filter(name => !registered.has(name))).toEqual([]);
    });

    it('offers the same artifact tools to the Claude Agent SDK and Pi in each profile (ART-13)', () => {
      const artifactTools = ['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'delete_artifact', 'export_artifact', 'write_artifact_data', 'read_rows', 'write_rows'];
      for (const profile of ['default', 'coding'] as const) {
        for (const extra of [{}, { includeThreadReport: true }, { hasProject: true }, { includeBrowser: false }]) {
          const isArtifactTool = (name: string) => name.includes('artifact') || name.endsWith('_rows');
          const claude = names({ profile, ...extra }).filter(isArtifactTool);
          const pi = getToolDefsAsJsonSchema({ prefix: 'mcp__session__', profile, ...extra }).map(d => d.name).filter(isArtifactTool);
          expect(claude).toEqual(artifactTools);
          expect(pi).toEqual(artifactTools.map(name => `mcp__session__${name}`));
        }
      }
      // Creating, updating and writing data are offered in read-only permission modes (a requested
      // artifact is workspace data, not a project file); deleting is not. Reads are read-only.
      const allowed = getSessionSafeAllowedToolNames();
      const blocked = getSessionSafeBlockedToolNames();
      for (const name of ['create_artifact', 'update_artifact', 'read_artifact', 'list_artifacts', 'write_artifact_data', 'read_rows', 'write_rows']) expect(allowed.has(name)).toBe(true);
      expect(blocked.has('delete_artifact')).toBe(true);
      expect(blocked.has('export_artifact')).toBe(true);
      expect(SESSION_TOOL_DEFS.filter(d => d.readOnly && (d.name.includes('artifact') || d.name.endsWith('_rows'))).map(d => d.name)).toEqual(['read_artifact', 'list_artifacts', 'read_rows']);
    });

    it('applies the same filter to the JSON Schema view (Pi)', () => {
      const pi = getToolDefsAsJsonSchema({ prefix: 'mcp__session__', profile: 'coding' }).map(d => d.name);
      expect(pi).toEqual(names({ profile: 'coding' }).map(name => `mcp__session__${name}`));
    });
  });

  it('hides browser_tool when includeBrowser is false', () => {
    expect(getSessionToolDefs().some(d => d.name === 'browser_tool')).toBe(true);
    expect(getSessionToolDefs({ includeBrowser: false }).some(d => d.name === 'browser_tool')).toBe(false);
    expect(getSessionToolDefs().some(d => d.name === 'browser_request_takeover')).toBe(true);
    expect(getSessionToolDefs({ includeBrowser: false }).some(d => d.name === 'browser_request_takeover')).toBe(false);
    expect(getSessionToolDefs().some(d => d.name === 'browser_handle_dialog')).toBe(true);
    expect(getSessionToolDefs({ includeBrowser: false }).some(d => d.name === 'browser_handle_dialog')).toBe(false);
  });
});

// ART-37: with artifacts off (by the person or the organisation) no artifact or page tool is
// offered, in any profile, whatever else is on.
describe('artifacts off', () => {
  it('offers no artifact or page tool in any profile', () => {
    for (const ARTIFACT of ARTIFACT_TOOL_NAMES) expect(ARTIFACT_SURFACE_TOOLS.has(ARTIFACT)).toBe(true);
    const shapes = [
      {},
      { profile: 'coding' as const, hasEnabledSources: true, hasProject: true },
      { includeThreadReport: true, includeTeamTools: true, includeOffice: true, includeBrowser: true },
    ];
    for (const shape of shapes) {
      const on = getSessionToolDefs({ ...shape }).map(d => d.name);
      const off = getSessionToolDefs({ ...shape, includeArtifacts: false }).map(d => d.name);
      expect(off.filter(name => ARTIFACT_SURFACE_TOOLS.has(name))).toEqual([]);
      // Only the artifact surface goes
      expect(on.filter(name => !ARTIFACT_SURFACE_TOOLS.has(name))).toEqual(off);
    }
    expect(getSessionToolDefs().some(d => d.name === 'create_artifact')).toBe(true);
  });
});
