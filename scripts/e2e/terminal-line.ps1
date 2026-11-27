param([switch]$All)
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$element = [System.Windows.Automation.AutomationElement]::FocusedElement
if ($element.Current.ClassName -ne 'TermControl') { "not-terminal"; exit 1 }
$pattern = $null
if (-not $element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) { "no-text"; exit 1 }
if ($All) { $pattern.DocumentRange.GetText(-1); exit 0 }
$selection = $pattern.GetSelection()
if ($selection.Length -eq 0) { "no-caret"; exit 1 }
$line = $selection[0].Clone()
$line.ExpandToEnclosingUnit([System.Windows.Automation.Text.TextUnit]::Line)
$line.GetText(600).TrimEnd()
