## What you can change

- Place the composer at the top, center, or bottom of the wide New thread screen. Use a floating composer that collapses to one line when empty, and move the model picker next to the microphone.
- Pick a preset or enter a custom hex color for the floating composer's Send and Stop buttons and the unread stripe.
- Add project separators, saved model labels, and unread highlights to bb's built-in thread list. Put an Add project button next to New thread.

## Open settings

Click the Composer Layout icon in the navigation rail. The **General** tab holds language, accent settings and the **OpenAI-compatible inference** switch. Choose English or Russian for the plugin interface. English is the default. You can also find settings in **Settings → Plugins → Composer Layout**, where bb's standard fields use English labels. Requires bb 0.51.0 or later.

## Shared AI connection

The switch starts off: the form is collapsed and suggestions use the saved ChatGPT subscription on bb's primary machine. Configure titles and commits in Settings → AI services. Turning inference on reveals the Endpoints form from openai-inference 0.4.1. Add any needed endpoints with ID, Model, URL and None, Variable or Literal key mode. Saved literal keys are never shown; they stay on the primary machine, bound to the endpoint's ID and URL. Both sources retain their settings when switched.

When inference is on, **Settings → AI services** offers one **Composer Layout** service under plugin `composer-layout`, with ID `subscription`. It uses the endpoint explicitly chosen in **Composer Layout → Chat → Follow-up suggestions**. Edit connections in **General → OpenAI-compatible inference**. ON does not change saved task selections. OFF resets `thread-title` and `commit-message` to **Automatic**, each only when a `composer-layout` service is selected, then unregisters the service; startup OFF clears the same stale selections. Other services, Off and Automatic are preserved for each task; voice is unchanged. Core resolves Automatic and may use Composer while ON. Reset failures stop the switch; some selections may already have changed. A later config write failure leaves reset selections in Automatic and inference ON. Both errors ask you to check AI services; selections are not rolled back. Invalid or removed endpoints stop generation. Known errors follow Composer's EN/RU language; changing language clears the old Test error and refreshes the AI service status. Read the README for CLI commands, migration and transport limits. Requests have no retries or automatic source changes.

## Optional follow-up suggestions

Enable suggestions to get a draft follow-up in an empty composer after a successful turn. The model is instructed to use the language of your prompt. Press Tab in the focused composer or tap Insert on a touch screen to add it to your draft. The Test button uses a sample in the plugin's selected language. The source line shows only the chosen endpoint ID and is hidden when inference is off. Edit endpoint models in General → OpenAI-compatible inference.

Suggestions are off by default and send the last prompt and response to the selected source. Migration preserves the subscription model, suggestion enabled flag and delay. A previously selected single OpenAI-compatible connection remains enabled as an endpoint. Changing the connection cancels current work and discards old suggestions.
