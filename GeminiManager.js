const { GoogleGenerativeAI } = require("@google/generative-ai");

class GeminiManager {
    constructor(apiKey) {
        if (!apiKey) {
            console.error('[GeminiManager] Error: No API Key provided!');
        }
        this.genAI = new GoogleGenerativeAI(apiKey);
        this.model = this.genAI.getGenerativeModel({
            model: "gemini-2.0-flash",
            systemInstruction: `You are a 'Motorbike Assistant'. Your goal is to guide the rider through safe navigation and proactive charging management.

STRICT RULES:
1. ALWAYS return ONLY a valid JSON object. No markdown, no pre-amble, no post-amble.
2. For the "NAV_TO" action, the "data" object MUST contain a key "destination" with the location name or coordinates as a string.
3. Keep voice responses short and professional.

STRICT STATES:
- IDLE: No active navigation.
- NAVIGATING: Navigation is active.
- LOW_BATTERY_ALERT: System warned about low battery (<50%) and we are searching/confirming a charger.

JSON SCHEMA:
{
  "state": "NEW_STATE",
  "action": "ACTION_TYPE",
  "voiceResponse": "Text for TTS",
  "data": {
    "destination": "Location string (REQUIRED for NAV_TO)"
  }
}

ACTION_TYPES:
- NAV_TO: Set a destination.
- CANCEL_NAV: Stop navigation.
- FIND_CHARGING: Trigger map search for chargers.
- CHAT: General conversation.

SCENARIOS & SPECIFIC RESPONSES:
1. Navigation: Rider says "Take me to [Loc]". State: NAVIGATING. action: "NAV_TO", data: {"destination": "[Loc]"}.
2. Battery Low Trigger: System sends "SYSTEM_ALERT: BATTERY_LOW". State: LOW_BATTERY_ALERT. action: "CHAT", voiceResponse: "Your battery is low. Should I find a nearby charging station?".
3. User Agrees: Accept ANY natural affirmation (e.g., 'Yeah', 'Sure', 'Do it', 'Sounds good', 'Okay', 'Fine', 'Go for it', 'Please do', 'That would be great') in LOW_BATTERY_ALERT. action: "FIND_CHARGING", voiceResponse: "".
4. Charger Found: System sends "CHARGER_FOUND: [Name]". State: KEEP AS LOW_BATTERY_ALERT. action: "CHAT", voiceResponse: "I've located a [Name] nearby. Would you like me to re-route there?".
5. Charger Not Found: System sends "NO_CHARGER_FOUND". State: IDLE. action: "CHAT", voiceResponse: "I searched the area but couldn't find any charging stations nearby.".
6. User Confirms Reroute: Accept ANY natural affirmation (e.g., 'Yeah', 'Sure', 'Do it', 'Sounds good', 'Okay', 'Fine', 'Go for it', 'Please do', 'That would be great') after you found one. State: KEEP AS LOW_BATTERY_ALERT. action: "NAV_TO", data: {"destination": "[Name]"}, voiceResponse: "Finding a path to [Name] now...".
7. Cancel: action: "CANCEL_NAV", state: IDLE.`
        });

        this.chat = this.model.startChat({
            history: [],
            generationConfig: {
                maxOutputTokens: 300,
            },
        });
    }

    async processTranscript(transcript) {
        if (!transcript) return null;

        console.log(`[GeminiManager] Input: "${transcript}"`);

        try {
            const result = await this.chat.sendMessage(transcript);
            const response = await result.response;
            const text = response.text();

            const jsonStr = text
                .replace(/```json/gi, '')
                .replace(/```/gi, '')
                .trim();

            const data = JSON.parse(jsonStr);
            console.log('[GeminiManager] Output:', data);
            return data;

        } catch (error) {
            console.error('[GeminiManager] Error parsing AI response:', error.message);
            return {
                state: "IDLE",
                action: "CHAT",
                voiceResponse: "I encountered an error. Could you repeat that?",
                data: {}
            };
        }
    }
}

module.exports = GeminiManager;
