import importlib.util
import pathlib
import unittest
spec = importlib.util.spec_from_file_location('e24', pathlib.Path(__file__).with_name('daily-lightweight.integration.py'))
e24 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(e24)


class SupervisorTests(unittest.TestCase):
    def test_strict_budget_and_reserve(self):
        self.assertTrue(e24.summarize_rss(10, [e24.TARGET - 10])['reserveGoalAchieved'])
        self.assertFalse(e24.summarize_rss(10, [e24.TARGET - 9])['reserveGoalAchieved'])
        self.assertFalse(e24.summarize_rss(10, [e24.BUDGET - 10])['withinBudget'])
        self.assertEqual(e24.summarize_rss(20, [100, 150, 110])['aggregateUpperBoundRssBytes'], 170)
        with self.assertRaises(RuntimeError):
            e24.summarize_rss(0, [100])

    def test_report_parity_and_mutation_rejection(self):
        ref = e24.REFERENCE[0]
        row = dict(zip(e24.KEYS, ref[:len(e24.KEYS)]))
        row.update(refreshIO=dict(zip(e24.IO_KEYS, ref[len(e24.KEYS):])), selected=300, revision=2, ledger=1, evidenceBuilds=3, missingProviderRejected=False, knownRoutes=300, processPeakRssBytes=800*e24.MIB)
        result = dict(report=row, integrity='pass', day=1, cas=2, evidenceBuilds=3, externalCalls=0, translationCalls=0, peakRssBytes=810*e24.MIB, withinBudget=True, pid=123, elapsedMs=100, collections=10)
        self.assertEqual(e24.validate_report(result, 0)['details'], 300)
        row['artifactDigest'] = 'wrong'
        with self.assertRaisesRegex(RuntimeError, 'parity mismatch'):
            e24.validate_report(result, 0)


if __name__ == '__main__':
    unittest.main()
