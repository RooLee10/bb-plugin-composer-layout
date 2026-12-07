---
name: composer-layout
description: Configure Composer Layout's OpenAI-compatible endpoints, subscription model and optional follow-up suggestions. Use for its inference switch, endpoints, key modes, delay or generation test.
---

# Composer Layout AI

In **Composer Layout → General → OpenAI-compatible inference**, OFF collapses
the form and uses the saved ChatGPT subscription on bb's primary machine for
suggestions. Configure titles and commits in Settings → AI services.
Fresh settings start OFF. ON reveals the
Endpoints form transferred from openai-inference 0.4.1: add/remove cards with
ID, Model, URL and None / Variable / Literal key mode. Saved IDs are immutable.
Keep both sources' settings when changing the switch.

- `bb composer-layout connection`: show inference enabled, subscription model,
  selected endpoint and endpoint metadata; never returns a key value.
- `bb composer-layout connection codex auto`: switch inference OFF and save the
  subscription model. A Codex catalog model ID can replace `auto`.
- `bb composer-layout endpoint my-endpoint 'https://gateway.example/v1' 'team/model' '${MY_AI_KEY}'`:
  create/update an endpoint. The optional key argument accepts only `${NAME}`;
  omitting it keeps an existing key or gives a new endpoint None. The URL ends
  before `/chat/completions`, without credentials, query or fragment; it may
  contain `${NAME}` references. A saved Literal key's URL can only change in
  the form, where the key can be entered again.
- `bb composer-layout connection endpoint my-endpoint`: explicitly select an
  endpoint for suggestions and the shared service, and switch inference ON.
- `bb composer-layout connection on` / `connection off`: change the source,
  keeping the endpoint selection, endpoints and subscription model.
- `bb composer-layout remove-endpoint my-endpoint`: remove an endpoint and key.

None sends no Authorization header. Variable resolves `${NAME}` in bb's daemon
environment on the primary machine; project-only variables do not reach it.
Reload the plugin after changing a referenced variable. Never read or print
environment or auth values. Use bb's secure environment-variable UI to provision
them. Literal is entered only in the form's password field, never in a command,
prompt or artifact. The host keeps it separately from KV, bound to ID and URL;
the form shows only Key set / Replace. A URL change without a new key, switching
to None/Variable or removal deletes it. Windows access depends on the inherited
data-directory ACL; mode 0600 alone is not a Windows ACL guarantee.

ON registers one AI service named **Composer Layout**, ID `subscription`:

```powershell
bb settings ai-services set thread-title subscription --plugin composer-layout
bb settings ai-services set commit-message subscription --plugin composer-layout
```

This service uses only the explicit endpoint selected in Composer Layout →
Chat → Follow-up suggestions. Edit endpoints in General → OpenAI-compatible
inference. ON leaves saved task selections unchanged. OFF resets `thread-title`
and `commit-message` to Automatic, each only if its selected service belongs to
`composer-layout`, then unregisters it; startup OFF clears the same stale selections.
Preserve other services, Off and Automatic for each task; leave voice unchanged.
Core resolves Automatic and may use Composer while ON. Reset errors stop OFF;
some selections may already have changed. A later config save error leaves reset
selections in Automatic and inference ON. Both errors ask you to check AI services;
selections are not rolled back. Retained callbacks reject requests;
no Composer entry remains in the OFF dropdown. Invalid ON configuration or
removing the selected endpoint fails without using another endpoint or the
subscription. These commands change bb's task selections: apply within the user's scope.
`bb settings ai-services test <task>` sends a real sample through the selection.

Suggestions: `get`, `enable`, `disable`, `delay <seconds>`, `test` under
`bb composer-layout`. `model <auto|model-id>` saves the subscription model and
enables suggestions without changing the inference switch; `model off` only
disables suggestions. `models` lists the Codex catalog. `test` requires enabled
suggestions and uses a synthetic EN/RU sample. The UI shows only the selected
endpoint ID when ON, with a selector when selection is needed; OFF has no source
line. Endpoint models stay in the Endpoints editor.

Migration preserves the subscription model, suggestion enabled flag and delay.
The former single-connection LiteLLM settings become endpoint `endpoint` with
their URL, model and key reference; an explicitly selected LiteLLM stays ON.
Startup OFF resets stale Composer title and commit selections as described above. The unpublished `connection`
service and endpoint-ID services are no longer registered; explicitly reassign
any tasks using them. `subscription` retains its ID but is now an ON-only endpoint service.

OpenAI-compatible generation makes one POST with
`stream:false,max_tokens:1024`, no retries, parameter negotiation, redirects or
automatic source changes. The response must have a string
`choices[0].message.content` and `finish_reason:"stop"`. Errors omit remote bodies,
transport error text and secrets; HTTP status and safe machine error codes remain.
Known errors use Composer's EN/RU language. Changing language clears old Test
errors, refreshes the AI service registration/status and cancels stale work.
Status checks local configuration/auth, not
remote availability. Codex retains ChatGPT auth and Responses SSE; expired
tokens require a normal sign-in, and API-key mode is rejected.

The common host generator accepts prompts up to 64 000 characters and returns
raw title/commit text up to 16 000 characters, with a 2 MiB response cap and a
60-second timeout. bb can cancel title/commit tasks earlier. Only suggestions
normalize whitespace and enforce 180 characters. Configuration changes cancel
work and invalidate old results, including changes during the final activity
read; turn deduplication remains in effect.
