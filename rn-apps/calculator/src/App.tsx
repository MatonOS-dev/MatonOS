import { useMemo, useState } from 'react';
import { useWindowDimensions } from 'react-native';
import { Host, Column, Row, Text, FilledTonalButton, Button, useMaterialColors } from '@expo/ui/jetpack-compose';
import { background, clip, fillMaxSize, fillMaxWidth, paddingAll, Shapes, weight } from '@expo/ui/jetpack-compose/modifiers';
import { StatusBar } from 'expo-status-bar';
import * as Clipboard from 'expo-clipboard';
import { evaluate } from './evaluate';

type History = { expression: string; result: string };
const standard = [['AC', '(', ')', '⌫'], ['7', '8', '9', '÷'], ['4', '5', '6', '×'], ['1', '2', '3', '−'], ['±', '0', '.', '+'], ['%', 'Copy', '=', '']];
const scientific = ['sin(', 'cos(', 'tan(', 'ln(', 'log(', '√(', 'xʸ', 'π', 'e', '!'];
export default function App(): React.JSX.Element {
  const colors = useMaterialColors();
  const { width } = useWindowDimensions();
  const [expression, setExpression] = useState('');
  const [history, setHistory] = useState<History[]>([]);
  const [degrees, setDegrees] = useState(true);
  const [showScientificOverride, setShowScientificOverride] = useState<boolean | null>(null);
  const showScientific = showScientificOverride ?? width >= 760;
  const [error, setError] = useState('');
  const result = useMemo(() => {
    if (!expression) return '';
    try { return evaluate(expression.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-'), degrees); }
    catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      const expectedWhileEditing = ['Incomplete expression', 'Empty expression', 'Expected a number', 'Missing )', 'Unexpected operator', 'Invalid number', 'Division by zero'];
      if (!expectedWhileEditing.includes(message)) console.error(`Calculator preview failed for ${expression}: ${message}`);
      return '';
    }
  }, [degrees, expression]);
  const append = (key: string) => {
    setError('');
    if (key === 'AC') { setExpression(''); return; }
    if (key === '⌫') { setExpression(expression.slice(0, -1)); return; }
    if (key === '±') { setExpression(expression ? `-(${expression})` : '-'); return; }
    if (key === 'Copy') { if (result) void Clipboard.setStringAsync(result).catch((cause: unknown) => console.error('Calculator clipboard copy failed', cause)); return; }
    if (key === '=') {
      try { const value = evaluate(expression.replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-'), degrees); setHistory([{ expression, result: value }, ...history]); setExpression(value); }
      catch (cause) { const message = cause instanceof Error ? cause.message : String(cause); console.error(`Calculator evaluation failed for ${expression}: ${message}`); setError(message); }
      return;
    }
    if (key === 'xʸ') { setExpression(`${expression}^`); return; }
    if (key === '√(') { setExpression(`${expression}sqrt(`); return; }
    if (key === 'π') { setExpression(`${expression}3.141592653589793`); return; }
    if (key === 'e') { setExpression(`${expression}2.718281828459045`); return; }
    if (key === '!') { setExpression(`${expression}!`); return; }
    setExpression(expression + key);
  };
  const expressionText = expression || '0';
  const rows = standard.map((row, ri) => <KeyRow key={`row-${ri}`} row={row} onPress={append} />);
  const sci = scientific.map((key) => <FilledTonalButton key={key} onClick={() => append(key)}><Text style={{ typography: 'titleMedium' }}>{key}</Text></FilledTonalButton>);
  const historyItems = history.map((item, i) => <Button key={`${i}-${item.expression}`} onClick={() => setExpression(item.expression)}><Text>{item.expression} = {item.result}</Text></Button>);
  return <Host style={{ flex: 1, width: '100%', height: '100%' }} useViewportSizeMeasurement><StatusBar style="auto"/><Column modifiers={[fillMaxSize(), paddingAll(24)]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
    <Text style={{ typography: 'headlineMedium' }}>Calculator</Text>
    <Column modifiers={[fillMaxWidth(), clip(Shapes.RoundedCorner(24)), background(colors.surfaceContainerHigh), paddingAll(18)]} verticalArrangement={{ spacedBy: 4 }} horizontalAlignment="end">
      <Text style={{ typography: 'displaySmall' }} color={colors.onSurface}>{expressionText}</Text>
      <Text style={{ typography: 'headlineSmall' }} color={colors.onSurfaceVariant}>{error || result}</Text>
    </Column>
    <Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 8 }}><Button onClick={() => setShowScientificOverride(!showScientific)}><Text>{showScientific ? 'Hide scientific' : 'Scientific'}</Text></Button><Button onClick={() => setDegrees(!degrees)}><Text>{degrees ? 'DEG' : 'RAD'}</Text></Button></Row>
    <Row modifiers={[fillMaxWidth()]} verticalAlignment="top" horizontalArrangement={{ spacedBy: 16 }}><Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: 8 }} horizontalAlignment="center">{rows}</Column>{showScientific ? <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: 8 }} horizontalAlignment="center"><Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 8 }}>{sci.slice(0, 5)}</Row><Row verticalAlignment="center" horizontalArrangement={{ spacedBy: 8 }}>{sci.slice(5)}</Row></Column> : null}</Row>
    <Text style={{ typography: 'titleMedium' }}>History</Text><Column verticalArrangement={{ spacedBy: 4 }} horizontalAlignment="start">{historyItems}</Column>
  </Column></Host>;
}

function KeyRow({ row, onPress }: { row: string[]; onPress: (key: string) => void }) {
  const items = row.map((key) => key ? <FilledTonalButton key={key} onClick={() => onPress(key)}><Text style={{ typography: 'titleMedium' }}>{key}</Text></FilledTonalButton> : null);
  return <Row horizontalArrangement={{ spacedBy: 8 }} verticalAlignment="center">{items}</Row>;
}
