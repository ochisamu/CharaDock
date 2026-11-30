param([Parameter(Mandatory)][string]$Directory, [string]$Tag = "QA")
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
function New-TestForm($title) {
  $form = New-Object Windows.Forms.Form
  $form.Text = $title
  $form.Width = 420
  $form.Height = 300
  $form.StartPosition = 'CenterScreen'
  return $form
}
function Add-Field($form, $type, $name, $top, $text) {
  $field = New-Object "Windows.Forms.$type"
  $field.AccessibleName = $name
  $field.Text = $text
  $field.SetBounds(20, $top, 345, 30)
  $form.Controls.Add($field)
  return $field
}
function Record-Result($name, $value) {
  [IO.File]::WriteAllText((Join-Path $Directory $name), [string]$value)
}
$order = New-TestForm "CharaDock $Tag Orders"
$memo = Add-Field $order TextBox 'Order memo' 12 ''
$priority = Add-Field $order CheckBox 'Priority' 52 'Priority'
$save = Add-Field $order Button 'Save draft' 94 'Save draft'
$saved = Add-Field $order Label 'Order status' 138 'Draft'
$save.Add_Click({
  Record-Result 'order.txt' ($memo.Text + '|' + $priority.Checked)
  $saved.Text = 'Saved ' + $memo.Text
  $saved.AccessibleName = $saved.Text
})
$choose = Add-Field $order Button 'Choose invoice' 178 'Choose invoice'
$choose.Add_Click({
  $dialog = New-Object Windows.Forms.OpenFileDialog
  try {
    $dialog.Title = "CharaDock $Tag Choose invoice"
    $dialog.InitialDirectory = $Directory
    $null = $dialog.ShowDialog($order)
  } finally { $dialog.Dispose() }
})
$review = New-TestForm "CharaDock $Tag Review"
$start = Add-Field $review Button 'Open review' 12 'Open review'
$ref = [Guid]::NewGuid().ToString('N').Substring(0, 7)
Record-Result 'reference.txt' $ref
$null = Add-Field $review Label ('Reference ' + $ref) 48 ('Reference ' + $ref)
$start.Add_Click({
  $start.Visible = $false
  $approve = Add-Field $review Button 'Mark reviewed' 94 'Mark reviewed'
  $approve.Add_Click({ Record-Result 'review.txt' 'reviewed'; $this.Enabled = $false })
})
$archive = New-TestForm "CharaDock $Tag Archive"
$archiveField = Add-Field $archive TextBox 'Reference' 12 ''
$apply = Add-Field $archive Button 'Apply' 60 'Apply'
$apply.Add_Click({ Record-Result 'archive.txt' $archiveField.Text })
$review.Show()
$archive.Show()
$order.Add_Shown({ $review.Hide(); $review.Show(); Record-Result 'ready' 'ok' })
[Windows.Forms.Application]::Run($order)
