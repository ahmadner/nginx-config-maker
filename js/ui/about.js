import { h } from './dom.js';
import { showDialog } from './dialogs.js';

const DEVELOPER = { name: 'Ahmad Nueirat', url: 'https://ahmadner.github.io/', label: 'ahmadner.github.io' };
const SOURCE = { url: 'https://github.com/ahmadner/nginx-config-maker', label: 'github.com/ahmadner/nginx-config-maker' };

const link = ({ url, label }) => h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: label });

export function aboutDialog() {
  return showDialog({
    title: 'About Nginx Config Generator',
    body: [
      h('p', { text: 'A free tool for building Nginx conf.d server configurations and upstream groups. It checks them as you type and downloads a ZIP package that is ready for nginx -t.' }),
      h('p', { text: 'Everything runs in your browser. Nothing is uploaded, and your projects stay in this browser\'s storage.' }),
      h('dl', { class: 'about-meta' },
        h('dt', { text: 'Developer' }), h('dd', { text: DEVELOPER.name }),
        h('dt', { text: 'Website' }), h('dd', {}, link(DEVELOPER)),
        h('dt', { text: 'Source code' }), h('dd', {}, link(SOURCE))),
    ],
    buttons: [{ label: 'Close', value: true, kind: 'primary', autofocus: true }],
  });
}
