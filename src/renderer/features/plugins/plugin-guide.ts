export const STARTER_PLUGIN_MANIFEST = {
  id: 'hello-custom-plugin',
  name: 'Hello Custom Plug-in',
  version: '1.0.0',
  author: 'Community Developer',
  description: 'Sample third-party plug-in showing a custom action, trigger, and command.',
  permissions: ['notifications', 'triggers', 'storage'] as const,
  actions: [
    {
      id: 'greet',
      name: 'Send custom greeting',
      description: 'Displays a custom notification with your message.',
      params: [
        {
          key: 'target',
          label: 'Recipient name',
          type: 'text' as const,
          defaultValue: 'Relay user',
          placeholder: 'World',
          required: true
        }
      ]
    }
  ],
  triggers: [
    {
      id: 'pulse',
      name: 'Custom plug-in pulse',
      description: 'Fires whenever this plug-in calls relay.emitTrigger("pulse").'
    }
  ],
  commands: [
    {
      id: 'emitPulse',
      name: 'Emit pulse trigger now',
      description: 'Runs immediately and fires rules listening to the pulse trigger.'
    }
  ]
}

export const STARTER_PLUGIN_CODE = `// Relay Third-Party Plug-in Entry (CommonJS)
module.exports = {
  async onLoad(relay) {
    relay.log('Plug-in loaded and ready.');
  },

  async onUnload() {
    // Clean up timers, sockets, or watchers when disabled.
  },

  actions: {
    async greet(params, relay, context) {
      const target = params.target || 'Relay user';
      const count = ((await relay.storage.get('greetCount')) || 0) + 1;
      await relay.storage.set('greetCount', count);
      await relay.notify('Custom Plug-in', \`Hello \${target}! (run #\${count})\`);
      return { ok: true, message: \`Greeted \${target} via \${context.ruleName || 'plug-in'}\` };
    }
  },

  commands: {
    async emitPulse(relay) {
      await relay.emitTrigger('pulse', { firedAt: Date.now() });
      await relay.notify('Plug-in Trigger Fired', 'Emitted "pulse" to connected Relay rules.');
      return { ok: true, message: 'Emitted pulse trigger' };
    }
  }
};
`

export const PLUGIN_HOVER_SUMMARY = [
  'Create a Relay plug-in in two files inside a folder (or a single .js file with a @relay-plugin header):',
  '1. relay-plugin.json — declares id, name, version, description, permissions (notifications, triggers, rules, storage, network, shell), plus actions, triggers, and commands.',
  '2. index.js — CommonJS module exporting onLoad(relay), onUnload(relay), actions: { ... }, and commands: { ... }.',
  'Inside handlers, call relay.notify(), relay.emitTrigger(), relay.runRule(), relay.storage, relay.http, or relay.exec() according to declared permissions.'
].join('\n')

export const PLUGIN_CREATION_GUIDE = `# How to Create a Relay Plug-in

Plug-ins add third-party, original, or custom features to Relay without modifying Relay's core codebase.
Note: Third-party plug-ins are not maintained or managed by Relay's official developers.

## Option A: Two-file folder (relay-plugin.json + index.js)

### 1. relay-plugin.json
${JSON.stringify({ ...STARTER_PLUGIN_MANIFEST, entry: 'index.js' }, null, 2)}

### 2. index.js
\`\`\`js
${STARTER_PLUGIN_CODE.trim()}
\`\`\`

## Option B: Single .js file
Place a \`/* @relay-plugin { ...manifest json... } */\` comment header at the top of a \`.js\` file and import it from the Plug-ins page.

## Available \`relay\` SDK APIs (gated by manifest \`permissions\`)
- \`relay.log(message, level?)\` — writes to Relay Activity log
- \`relay.notify(title, message)\` — requires \`"notifications"\`
- \`relay.emitTrigger(triggerId, payload?)\` — requires \`"triggers"\`; starts rules using this trigger
- \`relay.runRule(ruleIdOrName)\` — requires \`"rules"\`; runs an enabled Relay rule
- \`relay.storage.get/set/delete(key, val?)\` — requires \`"storage"\`; persistent per-plug-in JSON store
- \`relay.http.get/post/request(url, opts?)\` — requires \`"network"\`
- \`relay.exec(command, args?, opts?)\` — requires \`"shell"\`
`
