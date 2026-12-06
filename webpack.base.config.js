'use strict';

module.exports = {
  module: {
    rules: [
      {
        test: /\.js$/,
        include: [
          /\/mongoose\//i,
          /\/kareem\//i
        ],
        loader: 'babel-loader',
        options: {
          presets: [['@babel/preset-env', { targets: { ie: '11' } }]]
        }
      }
    ]
  },
  resolve: {
    fallback: { dns: false, fs: false, module: false, net: false, tls: false }
  },
  target: ['web', 'es5'],
  mode: 'production'
};