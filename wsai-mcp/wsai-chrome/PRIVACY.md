# Privacy and permissions

The extension reads and interacts with pages in the browser profile where you load it. `tabs` supports tab discovery, `scripting` supports page inspection/actions, `storage` keeps pairing and connection state, `alarms` supports reconnection and `sidePanel` displays local activity. The broad `<all_urls>` host permission is needed for autonomous visible-tab screenshots and cross-tab automation. Static content scripts target HTTP(S) only. Chrome keeps file-URL access disabled unless you explicitly enable it in the extension settings. The package does not request cookies, history, downloads or native messaging permissions.

The local bridge receives tool requests and page results. The extension does not send page data to a hosted WSAI service. The optional console can transmit messages and page information to a provider you explicitly configure. Agent clients have their own data handling policies.

Runtime data includes a bridge token, optional provider settings/keys, screenshots and local session state. The extension stores pairing/connection information locally and recent activity for its side panel. Remove the extension and the data directory to remove this data. Keys are not encrypted by this application.

This is a source release loaded unpacked in Developer mode, not a claim of Chrome Web Store approval.
