from setuptools import setup

APP = ['hmi_launcher.py']
DATA_FILES = [
    'serial-bridge.js',
    'GeminiManager.js',
    '.env',
    ('public', ['public/index.html']),
    ('public/css', ['public/css/hmi-style.css']),
    ('public/js', ['public/js/map-logic.js', 'public/js/BatteryManager.js'])
]
OPTIONS = {
    'argv_emulation': True,
    'packages': ['tkinter'],
    'plist': {
        'CFBundleName': 'BridgeAppLauncher',
        'CFBundleDisplayName': 'Bridge App Launcher',
        'CFBundleIdentifier': 'com.motobikemap.bridgeapp',
        'CFBundleVersion': '1.0.0',
        'CFBundleShortVersionString': '1.0.0',
    }
}

setup(
    app=APP,
    data_files=DATA_FILES,
    options={'py2app': OPTIONS},
    setup_requires=['py2app'],
)
