import tkinter as tk
from tkinter import scrolledtext, messagebox
import os
import subprocess
import threading
import sys

class BridgeLauncher:
    def __init__(self, root):
        self.root = root
        self.root.title("MotoBike Map AI - Bridge App Launcher")
        self.root.geometry("600x500")
        self.root.configure(bg="#1e1e1e")

        self.env_path = ".env"
        self.process = None

        # UI Components
        self.create_widgets()
        self.load_env()

    def create_widgets(self):
        # Header
        header = tk.Label(self.root, text="HMI Bridge Launcher", font=("Arial", 16, "bold"), fg="#ffffff", bg="#1e1e1e", pady=10)
        header.pack()

        # Input Frame
        input_frame = tk.Frame(self.root, bg="#1e1e1e")
        input_frame.pack(pady=10, padx=20, fill="x")

        # Serial Port
        tk.Label(input_frame, text="SERIAL_PORT:", fg="#ffffff", bg="#1e1e1e").grid(row=0, column=0, sticky="w")
        self.serial_entry = tk.Entry(input_frame, width=40)
        self.serial_entry.grid(row=0, column=1, pady=5)

        # Gemini API Key
        tk.Label(input_frame, text="GEMINI_API_KEY:", fg="#ffffff", bg="#1e1e1e").grid(row=1, column=0, sticky="w")
        self.gemini_entry = tk.Entry(input_frame, width=40)
        self.gemini_entry.grid(row=1, column=1, pady=5)

        # Maps API Key
        tk.Label(input_frame, text="Maps_API_KEY:", fg="#ffffff", bg="#1e1e1e").grid(row=2, column=0, sticky="w")
        self.maps_entry = tk.Entry(input_frame, width=40)
        self.maps_entry.grid(row=2, column=1, pady=5)

        # Buttons Frame
        btn_frame = tk.Frame(self.root, bg="#1e1e1e")
        btn_frame.pack(pady=10)

        self.update_btn = tk.Button(btn_frame, text="SAVE CONFIG", command=self.update_env, bg="#ECF0F1", fg="black", font=("Outfit", 12, "bold"), highlightbackground="#2C3E50", padx=25, pady=10)
        self.update_btn.pack(side="left", padx=5)

        self.start_btn = tk.Button(btn_frame, text="START BRIDGE", command=self.toggle_bridge, bg="#2ECC71", fg="black", font=("Outfit", 12, "bold"), highlightbackground="#2C3E50", padx=25, pady=10)
        self.start_btn.pack(side="left", padx=5)

        self.root.update_idletasks()

        # Log Widget
        tk.Label(self.root, text="Debug Console:", fg="#ffffff", bg="#1e1e1e").pack(anchor="w", padx=20)
        self.log_widget = scrolledtext.ScrolledText(self.root, height=15, bg="#000000", fg="#00ff00", font=("Courier", 10))
        self.log_widget.pack(pady=5, padx=20, fill="both", expand=True)

    def load_env(self):
        if not os.path.exists(self.env_path):
            return

        with open(self.env_path, "r") as f:
            lines = f.readlines()
            for line in lines:
                if "=" in line and not line.startswith("#"):
                    key, val = line.strip().split("=", 1)
                    if key == "SERIAL_PORT":
                        self.serial_entry.insert(0, val)
                    elif key == "GEMINI_API_KEY":
                        self.gemini_entry.insert(0, val)
                    elif key == "GOOGLE_MAPS_API_KEY":
                        self.maps_entry.insert(0, val)

    def update_env(self):
        new_values = {
            "SERIAL_PORT": self.serial_entry.get(),
            "GEMINI_API_KEY": self.gemini_entry.get(),
            "GOOGLE_MAPS_API_KEY": self.maps_entry.get()
        }

        updated_lines = []
        existing_keys = set()

        if os.path.exists(self.env_path):
            with open(self.env_path, "r") as f:
                lines = f.readlines()
                for line in lines:
                    found = False
                    for key, val in new_values.items():
                        if line.startswith(f"{key}="):
                            updated_lines.append(f"{key}={val}\n")
                            existing_keys.add(key)
                            found = True
                            break
                    if not found:
                        updated_lines.append(line)

        # Add missing keys
        for key, val in new_values.items():
            if key not in existing_keys:
                updated_lines.append(f"{key}={val}\n")

        with open(self.env_path, "w") as f:
            f.writelines(updated_lines)
        
        messagebox.showinfo("Success", ".env file updated successfully!")

    def log(self, message):
        self.log_widget.insert(tk.END, message)
        self.log_widget.see(tk.END)

    def toggle_bridge(self):
        if self.process and self.process.poll() is None:
            self.stop_bridge()
        else:
            self.start_bridge()

    def start_bridge(self):
        self.log("Starting Node.js bridge...\n")
        try:
            self.process = subprocess.Popen(
                ["node", "serial-bridge.js"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                bufsize=1
            )
            
            self.start_btn.config(text="STOP BRIDGE", bg="#E74C3C", fg="black")
            self.root.update_idletasks()

            threading.Thread(target=self.stream_logs, daemon=True).start()
        except Exception as e:
            messagebox.showerror("Error", f"Failed to start process: {e}")

    def stop_bridge(self):
        if self.process:
            self.log("\nStopping Bridge...\n")
            self.process.terminate()
            self.process.wait() # Wait for process to actually terminate
            self.process = None
            self.start_btn.config(text="START BRIDGE", bg="#2ECC71", fg="black")
            self.root.update_idletasks()

    def stream_logs(self):
        if not self.process or not self.process.stdout:
            return

        try:
            for line in iter(self.process.stdout.readline, ""):
                if not self.process: # Safety break if process was cleared
                    break
                self.log(line)
            
            if self.process and self.process.stderr:
                for line in iter(self.process.stderr.readline, ""):
                    if not self.process:
                        break
                    if line:
                        self.log(f"ERROR: {line}")
        except (ValueError, AttributeError, OSError) as e:
            # Catch errors when pipes are closed or process is None
            pass
        finally:
            # When process ends, reset button
            if self.process:
                self.root.after(0, self.stop_bridge)

if __name__ == "__main__":
    root = tk.Tk()
    app = BridgeLauncher(root)
    root.mainloop()
