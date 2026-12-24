// Asks Windows for every printer it has and what each can do. Reads only: it never prints.
import { execFile } from "node:child_process";

/** One printer, as Windows describes it. Null means Windows could not say. */
export type WindowsPrinter = {
  name: string;
  port: string;
  driver: string;
  /** "Use printer offline" is ticked in Windows. */
  offline: boolean;
  /** Win32_Printer.ExtendedPrinterStatus, for example 7 is offline and 8 is paused. */
  status: number;
  /** Win32_Printer.DetectedErrorState, for example 4 is out of paper and 8 is a jam. */
  error: number;
  colour: boolean | null;
  doubleSided: boolean | null;
  a4: boolean | null;
};

// The abilities come from the printer's own capability list (PrintCapabilities), because the
// simpler Win32_Printer.Capabilities field can claim colour for a printer that has none.
// The script is fixed: nothing from outside is put into it.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$psf = 'http://schemas.microsoft.com/windows/2003/08/printing/printschemaframework'
$list = @(Get-CimInstance Win32_Printer | ForEach-Object {
  $p = $_
  $colour = $null; $duplex = $null; $a4 = $null
  try {
    [xml]$x = (Get-PrintConfiguration -PrinterName $p.Name).PrintCapabilitiesXML
    $ns = New-Object Xml.XmlNamespaceManager $x.NameTable
    $ns.AddNamespace('psf', $psf)
    $options = { param($feature) @($x.SelectNodes("//psf:Feature[@name='$feature']/psf:Option", $ns) | ForEach-Object { $_.GetAttribute('name') }) }
    $colour = (& $options 'psk:PageOutputColor') -contains 'psk:Color'
    $sides = & $options 'psk:JobDuplexAllDocumentsContiguously'
    $duplex = ($sides -contains 'psk:TwoSidedLongEdge') -or ($sides -contains 'psk:TwoSidedShortEdge')
    $a4 = (& $options 'psk:PageMediaSize') -contains 'psk:ISOA4'
  } catch { }
  if ($null -eq $a4 -and $p.PrinterPaperNames) { $a4 = @($p.PrinterPaperNames) -contains 'A4' }
  [pscustomobject]@{
    name = [string]$p.Name; port = [string]$p.PortName; driver = [string]$p.DriverName
    offline = [bool]$p.WorkOffline; status = [int]$p.ExtendedPrinterStatus; error = [int]$p.DetectedErrorState
    colour = $colour; doubleSided = $duplex; a4 = $a4
  }
})
ConvertTo-Json -InputObject $list -Depth 3 -Compress
`;

/** Runs the script above. Takes a few seconds. Fails with a plain message if Windows does not answer. */
export function listWindowsPrinters(): Promise<WindowsPrinter[]> {
  if (process.platform !== "win32") return Promise.reject(new Error("The print program runs only on Windows."));
  const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
  return new Promise((resolve, reject) => {
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { timeout: 60_000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(new Error("Windows did not list its printers. Restart the print program, or restart the PC."));
        try {
          resolve(readWindowsPrinters(stdout));
        } catch {
          reject(new Error("Windows listed its printers in a way the print program does not understand."));
        }
      },
    );
  });
}

/** Checks the script's answer. Throws if it is not the expected list. */
export function readWindowsPrinters(json: string): WindowsPrinter[] {
  const rows: unknown = JSON.parse(json.replace(/^﻿/, ""));
  if (!Array.isArray(rows)) throw new Error("not a list");
  return rows.map((row: Record<string, unknown>) => {
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    const yesNo = (value: unknown) => (typeof value === "boolean" ? value : null);
    if (typeof row.name !== "string" || row.name.length === 0) throw new Error("a printer has no name");
    return {
      name: row.name,
      port: text(row.port),
      driver: text(row.driver),
      offline: row.offline === true,
      status: typeof row.status === "number" ? row.status : 0,
      error: typeof row.error === "number" ? row.error : 0,
      colour: yesNo(row.colour),
      doubleSided: yesNo(row.doubleSided),
      a4: yesNo(row.a4),
    };
  });
}
