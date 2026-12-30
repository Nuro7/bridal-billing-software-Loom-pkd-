# Direct receipt printing

Use **Print via LAN** or **Print via Bluetooth** on the saved document. The Boutique OS server sends that document directly to the configured ESC/POS thermal printer. The result reports whether the write completed. Check the paper before retrying a failed or uncertain send. **Print or save PDF using system dialog** remains available for A4 and PDF copies.

## Wired LAN

1. Connect an ESC/POS thermal printer to the same network as the computer running Boutique OS. Find its address on the printer's network configuration slip. Use a reserved IP so it stays stable.
2. Configure the project's local .env on the Boutique OS computer. Replace the example IP with the printer's address.

```dotenv
PRINTER_MODE=lan
PRINTER_LAN_HOST=192.168.1.50
PRINTER_LAN_PORT=9100
PRINTER_COLUMNS=42
PRINTER_CUT=false
```

LAN is the default. Use 32 columns as a starting point for 58 mm paper, or 42 for 80 mm. Turn on PRINTER_CUT only for a printer with an ESC/POS cutter.

## Bluetooth

Pair the printer with the Windows computer running the API. Use the **outgoing** virtual COM port for a Classic Bluetooth Serial Port Profile (SPP) printer. Check the port and serial settings on the printer and in Windows. Replace COM7 and the example baud rate as needed.

```dotenv
PRINTER_MODE=bluetooth
PRINTER_BLUETOOTH_COM=COM7
PRINTER_BLUETOOTH_BAUD=9600
PRINTER_COLUMNS=42
PRINTER_CUT=false
```

Bluetooth mode sends only to the COM port. BLE-only and vendor-specific printer protocols require a compatible bridge. The receipt uses printer-safe Latin text and INR amounts. Use the system print/PDF option for other scripts.

After changing .env, restart the Boutique OS API. Sign in as owner and use **Settings → Receipt printer → Print test receipt**. Check the paper width, text and feed before printing live bills.
