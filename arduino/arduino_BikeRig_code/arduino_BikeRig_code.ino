/*
 * LEONARDO RECOVERY CODE
 * Use this to force-detect the Switch and Button
 */

const int throttlePin = A0;
const int modePin = A1;
const int buttonPin = A2;

int lastSpeed = -1;
String lastMode = "";
int lastButtonState = -1;

void setup() {
  Serial.begin(9600);
  // No 'while(!Serial)' here so it starts immediately like the Uno

  pinMode(modePin, INPUT);
  pinMode(buttonPin, INPUT_PULLUP);
}

void loop() {
  // --- 1. THROTTLE (Averaged, calibrated to physical range) ---
  int rawSum = 0;
  for (int i = 0; i < 4; i++) {
    rawSum += analogRead(throttlePin);
  }
  int rawThrottle = rawSum / 4;

  // Calibrated: rest ~170, full twist ~740
  int speed = map(rawThrottle, 170, 740, 0, 100);
  speed = constrain(speed, 0, 100);

  // Small dead zone at rest to kill noise (0-2 → 0)
  if (speed <= 2) speed = 0;

  if (abs(speed - lastSpeed) > 1) {
    Serial.print("speed:");
    Serial.println(speed);
    lastSpeed = speed;
  }

  // --- 2. SWITCH (Diagnostic Logic) ---
  // We will read this as ANALOG to see what's actually happening
  int rawMode = analogRead(modePin);
  String currentMode = (rawMode < 300) ? "eco" : "normal";

  if (currentMode != lastMode) {
    Serial.print("mode:");
    Serial.println(currentMode);
    lastMode = currentMode;
  }

  // --- 3. BUTTON (Force Check) ---
  // If digitalRead fails, we check the analog voltage
  int rawButton = analogRead(buttonPin);
  int buttonState = (rawButton < 200) ? LOW : HIGH; // LOW = Pressed

  if (buttonState != lastButtonState) {
    if (buttonState == LOW) {
      Serial.println("button:pressed");
    } else {
      Serial.println("button:released");
    }
    lastButtonState = buttonState;
  }

  delay(30);
}
