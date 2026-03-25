require('dotenv').config();
const { GoogleGenerativeAI } = require("@google/generative-ai");

async function listModels() {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    try {
        // There isn't a direct listModels method on the client instance in some versions,
        // but let's try to infer or just test a known working one if list fails.
        // Actually, the error message suggested calling ListModels. 
        // In the Node SDK, it might be separate. 
        // Let's try a simple generation with "gemini-1.5-flash-latest" as a guess first?
        // No, let's try to find the method. 
        // If the SDK doesn't expose listModels easily, we can try `gemini-1.5-flash-001`.

        console.log("Testing gemini-1.5-flash-001...");
        const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash-001" });
        const result = await model.generateContent("Hello");
        console.log("Success with gemini-1.5-flash-001");

    } catch (error) {
        console.error("Error with gemini-1.5-flash-001:", error.message);

        try {
            console.log("Testing gemini-1.0-pro...");
            const model = genAI.getGenerativeModel({ model: "gemini-1.0-pro" });
            const result = await model.generateContent("Hello");
            console.log("Success with gemini-1.0-pro");
        } catch (e) {
            console.error("Error with gemini-1.0-pro:", e.message);
        }
    }
}

listModels();
